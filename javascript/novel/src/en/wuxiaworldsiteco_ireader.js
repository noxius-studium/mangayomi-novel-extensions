const mangayomiSources = [
  {
    "name": "WuxiaWorldSite.co",
    "id": 512689547,
    "baseUrl": "https://wuxiaworldsite.co",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://wuxiaworldsite.co/",
    "dateFormat": "",
    "dateFormatLocale": "",
    "isNsfw": false,
    "hasCloudflare": false,
    "sourceCodeUrl": "",
    "apiUrl": "",
    "version": "1.0.0",
    "isManga": false,
    "itemType": 2,
    "isFullData": false,
    "appMinVerReq": "0.5.0",
    "additionalParams": "",
    "sourceCodeLanguage": 1,
    "notes": "Ported from IReader wuxiaworldsiteco: batch entry targets DateParser.kt, behaviour taken from companion WuxiaWorld.kt (ajax-story.ajax cards, get-full-list.ajax chapters).",
    "pkgPath": "novel/src/en/wuxiaworldsiteco_ireader.js"
  }
];

// Mangayomi extensions are standalone scripts, so retry helpers live here.
function cfDelay(ms) {
  return typeof setTimeout === "function"
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

async function cfRetry(work, retries = 3, baseDelay = 700) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await work(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === retries) break;
      await cfDelay(baseDelay * Math.pow(2, attempt));
    }
  }
  throw lastError;
}

// Behavioural port of the companion DateParser object.
function parseChapterDate(raw) {
  const text = String(raw || "").trim();
  if (!text) return "0";
  const lower = text.toLowerCase();
  if (lower.includes("ago")) {
    const match = lower.match(/(\d+)\s*(sec|second|min|minute|hour|day|week|month|year)/);
    if (!match) return "0";
    const value = parseInt(match[1], 10);
    const unit = match[2];
    const multipliers = {
      sec: 1000, second: 1000, min: 60000, minute: 60000,
      hour: 3600000, day: 86400000, week: 604800000,
      month: 2592000000, year: 31536000000
    };
    return String(Date.now() - value * (multipliers[unit] || 0));
  }
  const iso = Date.parse(text);
  if (!isNaN(iso)) return String(iso);
  const monthName = text.match(/([A-Za-z]+)\s+(\d{1,2}),?\s*(\d{4})/);
  if (monthName) {
    const parsed = Date.parse(monthName[1] + " " + monthName[2] + ", " + monthName[3]);
    if (!isNaN(parsed)) return String(parsed);
  }
  const numeric = text.match(/(\d{1,4})[\/\-.](\d{1,2})[\/\-.](\d{1,4})/);
  if (numeric) {
    const a = parseInt(numeric[1], 10), b = parseInt(numeric[2], 10), c = parseInt(numeric[3], 10);
    let year, month, day;
    if (a > 1000) { year = a; month = b; day = c; }
    else if (c > 1000) { year = c; if (a > 12) { month = b; day = a; } else { month = a; day = b; } }
    else return "0";
    return String(Date.UTC(year, month - 1, day));
  }
  return "0";
}

class DefaultExtension extends MProvider {
  constructor() {
    super();
    this.client = new Client();
  }

  getPreference(key) {
    return new SharedPreferences().get(key);
  }

  getHeaders(url) {
    return {
      Referer: this.source.baseUrl,
      Origin: this.source.baseUrl,
      "Cache-Control": "max-age=0",
      "User-Agent": "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36"
    };
  }

  async requestText(url, headers) {
    return await cfRetry(async () => {
      const response = headers
        ? await this.client.get(url, headers)
        : await this.client.get(url);
      if (!response || response.statusCode !== 200) {
        throw new Error("HTTP " + (response ? response.statusCode : "none") + " for " + url);
      }
      const body = response.body;
      if (typeof body === "string" && body.includes("You are being rate limited")) {
        throw new Error("Rate limited by " + url);
      }
      return body;
    }, 3, 700);
  }

  async requestPost(url, headers, body) {
    return await cfRetry(async () => {
      const response = await this.client.post(url, headers, body);
      if (!response || response.statusCode !== 200) {
        throw new Error("HTTP " + (response ? response.statusCode : "none") + " for " + url);
      }
      const text = response.body;
      if (typeof text === "string" && text.includes("You are being rate limited")) {
        throw new Error("Rate limited by " + url);
      }
      return text;
    }, 3, 700);
  }

  async requestDoc(url, headers) {
    return new Document(await this.requestText(url, headers));
  }

  absolute(href) {
    if (!href) return "";
    if (href.startsWith("http")) return href;
    if (href.startsWith("//")) return "https:" + href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  async fetchAjaxList(orderBy, page) {
    const headers = Object.assign({}, this.getHeaders(this.source.baseUrl), {
      "Content-Type": "application/x-www-form-urlencoded"
    });
    const body = {
      count: "6",
      genres_include: "",
      keyword: "",
      limit: "6",
      order_by: orderBy,
      order_type: "DESC",
      page: String(page)
    };
    const html = await this.requestPost(this.source.baseUrl + "/ajax-story.ajax", headers, body);
    const doc = new Document(html);
    return this.parseList(doc);
  }

  parseList(doc) {
    const list = [];
    doc.select(".item").forEach((item) => {
      const link = item.selectFirst("a");
      if (!link) return;
      const href = link.getHref || link.attr("href") || "";
      if (!href) return;
      const imageNode = item.selectFirst("img");
      list.push({
        name: link.attr("title") || link.text.trim(),
        link: this.absolute(href),
        imageUrl: imageNode ? this.absolute(imageNode.attr("src") || "") : ""
      });
    });
    return { list, hasNextPage: !!doc.selectFirst(".paging_section") };
  }

  async getPopular(page) {
    return await this.fetchAjaxList("views", page);
  }

  async getLatestUpdates(page) {
    return await this.fetchAjaxList("real_time", page);
  }

  async search(query, page, filters) {
    const url = this.source.baseUrl + "/search/" + encodeURIComponent(String(query || ""));
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst("h1.heading_read");
    const name = nameNode ? nameNode.text.trim() : "";
    const coverNode = doc.selectFirst(".img-read img");
    const cover = coverNode ? this.absolute(coverNode.attr("src") || "") : "";
    const authorNode = doc.selectFirst(".content-reading p");
    const author = authorNode ? authorNode.text.trim() : "";
    const description = doc
      .select(".story-introduction-content p")
      .map((node) => node.text.trim())
      .filter(Boolean)
      .join("\n\n");
    const genre = doc.select(".tags a").map((node) => node.text.trim()).filter(Boolean);
    const statusNode = doc.selectFirst(".a_tag_item:last-child");
    const statusText = statusNode ? statusNode.text : "";
    const status = /completed/i.test(statusText) ? 1 : /ongoing|on-going/i.test(statusText) ? 0 : 5;

    const idNode = doc.selectFirst(".story-introduction__toggler span");
    const bookId = idNode ? (idNode.attr("data-id") || "") : "";
    const chapterUrl = this.source.baseUrl + "/get-full-list.ajax?id=" + bookId;
    const chapterDoc = await this.requestDoc(chapterUrl, this.getHeaders(chapterUrl));
    const chapters = [];
    chapterDoc.select("a").forEach((item) => {
      const href = item.getHref || item.attr("href") || "";
      if (!href) return;
      const linkNode = item.selectFirst("a:not(i)") || item;
      const dateNode = item.selectFirst("i");
      chapters.push({
        name: linkNode.text.trim(),
        url: this.absolute(href),
        scanlator: "",
        dateUpload: parseChapterDate(dateNode ? dateNode.text : "")
      });
    });

    return { name, link: url, imageUrl: cover, description, author, genre, status, chapters };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const paragraphs = doc
      .select(".content-story p")
      .map((node) => node.text.trim())
      .filter(Boolean);
    // IReader drops the first paragraph (site boilerplate).
    return paragraphs.slice(1).map((text) => "<p>" + text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("google_translate_element") && !line.includes("wuxiaworldsite.co"))
      .join("\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { name: "Latest", value: "latest" },
          { name: "Popular", value: "popular" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
