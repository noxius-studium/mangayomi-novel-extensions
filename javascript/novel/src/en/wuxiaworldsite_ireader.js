const mangayomiSources = [
  {
    "name": "WuxiaWorld.site",
    "id": 4091786157,
    "baseUrl": "https://wuxiaworld.site",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://wuxiaworld.site/",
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
    "notes": "Ported from IReader wuxiaworldsite: batch entry targets DateParser.kt, behaviour taken from companion WuxiaWorld.kt (novels-list cards, AJAX chapters, reading-content).",
    "pkgPath": "novel/src/en/wuxiaworldsite_ireader.js"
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
      "User-Agent": "Mozilla/5.0 (Linux; Android 12; Pixel 6 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.85 Mobile Safari/537.36 OPR/66.2.3445.62346"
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

  listingUrl(mode, page, query) {
    if (mode === "search") {
      return this.source.baseUrl + "/?s=" + encodeURIComponent(query) +
        "&post_type=wp-manga&op=&author=&artist=&release=&adult=";
    }
    const suffix = mode === "popular" ? "?m_orderby=views" : "";
    return this.source.baseUrl + "/novels-list/page/" + page + "/" + suffix;
  }

  async fetchList(url, selector) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select(selector).forEach((card) => {
      const titleNode = card.selectFirst("h3.h5 a, div.post-title h3.h4 a");
      if (!titleNode) return;
      const href = titleNode.getHref || titleNode.attr("href") || "";
      if (!href) return;
      const imageNode = card.selectFirst("img");
      const rawCover = imageNode ? (imageNode.attr("data-src") || "") : "";
      list.push({
        name: titleNode.text.trim(),
        link: this.absolute(href),
        imageUrl: rawCover ? this.absolute(rawCover) : ""
      });
    });
    const next = doc.selectFirst("div.nav-previous>a");
    return { list, hasNextPage: !!next };
  }

  async getPopular(page) {
    return await this.fetchList(this.listingUrl("popular", page, ""), "div.page-item-detail");
  }

  async getLatestUpdates(page) {
    return await this.fetchList(this.listingUrl("latest", page, ""), "div.page-item-detail");
  }

  async search(query, page, filters) {
    return await this.fetchList(this.listingUrl("search", page, query), "div.c-tabs-item__content");
  }

  async chapterDocFromPost(bookUrl) {
    let html = await this.requestPost(bookUrl.replace(/\/$/, "") + "/ajax/chapters/", this.getHeaders(bookUrl), {});
    let doc = new Document(html);
    if (!doc.select("li.wp-manga-chapter").length) {
      html = await this.requestPost(bookUrl, this.getHeaders(bookUrl), {});
      doc = new Document(html);
    }
    return doc;
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst("div.post-title>h1");
    const name = nameNode ? nameNode.text.trim() : "";
    const coverNode = doc.selectFirst("div.summary_image a img");
    const cover = coverNode ? this.absolute(coverNode.attr("data-src") || "") : "";

    const linkNode = doc.selectFirst("div.cur div.wp a:nth-child(5)");
    const bookUrl = linkNode ? this.absolute(linkNode.getHref || linkNode.attr("href") || "") || url : url;

    const authorNode = doc.selectFirst("div.author-content>a");
    const author = authorNode ? (authorNode.attr("title") || authorNode.text.trim()) : "";
    const description = doc
      .select("div.description-summary div.summary__content p")
      .map((node) => node.text.trim())
      .join("\n\n");
    const genre = doc.select("div.genres-content a").map((node) => node.text.trim()).filter(Boolean);
    const statusNode = doc.selectFirst("div.post-status div.summary-content");
    const statusText = statusNode ? statusNode.text : "";
    const status = /ongoing/i.test(statusText) ? 0 : /completed/i.test(statusText) ? 1 : 5;

    const chapterDoc = await this.chapterDocFromPost(bookUrl);
    const chapters = [];
    chapterDoc.select("li.wp-manga-chapter").forEach((item) => {
      const link = item.selectFirst("a");
      if (!link) return;
      const href = link.getHref || link.attr("href") || "";
      if (!href) return;
      const dateNode = item.selectFirst("i");
      chapters.push({
        name: link.text.trim(),
        url: this.absolute(href),
        scanlator: "",
        dateUpload: parseChapterDate(dateNode ? dateNode.text : "")
      });
    });
    chapters.reverse();

    return { name, link: bookUrl, imageUrl: cover, description, author, genre, status, chapters };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const headings = doc.select("div.read-container .reading-content h3").map((node) => node.outerHtml);
    const paragraphs = doc
      .select("div.read-container .reading-content p")
      .map((node) => node.text.replace("Read latest Chapters at Wuxia World . Site Only", "").trim())
      .filter(Boolean)
      .map((text) => "<p>" + text + "</p>");
    return headings.concat(paragraphs).join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .map((line) => line.replace("Come and read on our website wuxia worldsite. Thanks", ""))
      .filter((line) => !!line.trim())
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
