const mangayomiSources = [
  {
    "name": "Webnovel.com",
    "id": 4211519235,
    "baseUrl": "https://www.webnovel.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.webnovel.com/",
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
    "notes": "Ported from IReader webnovelcom: batch entry targets DateParser.kt, behaviour taken from its companion Webnovel.kt (listings, catalog chapters, DateParser dates).",
    "pkgPath": "novel/src/en/webnovelcom_ireader.js"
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

// Behavioural port of the companion DateParser object (relative and absolute dates).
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
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36"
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

  async requestDoc(url, headers) {
    return new Document(await this.requestText(url, headers));
  }

  absolute(href) {
    if (!href) return "";
    if (href.startsWith("http")) return href;
    if (href.startsWith("//")) return "https:" + href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  thumbnail(href, attribute) {
    const value = href || "";
    return value.startsWith("//") ? "https:" + value : (value.startsWith("http") ? value : "https:" + value);
  }

  listingUrl(kind, page, query) {
    const base = this.source.baseUrl;
    if (kind === "search") {
      let type = "novel";
      let keywords = String(query || "");
      if (keywords.startsWith("fanfic")) {
        type = "fanfic";
        keywords = keywords.slice("fanfic".length);
      }
      keywords = keywords.replace(/ /g, "+");
      return base + "/search?keywords=" + keywords + "&type=" + type + "&pageIndex=" + page;
    }
    const orderBy = kind === "popular" ? 1 : 5;
    const category = kind === "fanfic" ? "fanfic" : "novel";
    return base + "/stories/" + category + "?pageIndex=" + page + "&orderBy=" + orderBy;
  }

  async fetchList(url, selector, searchMode) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select(selector).forEach((element) => {
      const href = element.getHref || element.attr("href") || "";
      if (!href) return;
      const title = element.attr("title") || "";
      const imageNode = element.selectFirst("img");
      const image = imageNode ? (imageNode.attr(searchMode ? "src" : "data-original") || "") : "";
      if (title || href) {
        list.push({
          name: title,
          link: this.absolute(href),
          imageUrl: image ? (searchMode ? this.thumbnail(image, "src") : this.thumbnail(image, "data-original")) : ""
        });
      }
    });
    return { list, hasNextPage: list.length > 0 };
  }

  async getPopular(page) {
    return await this.fetchList(this.listingUrl("latest", page, ""), "div.j_category_wrapper li.fl a.g_thumb", false);
  }

  async getLatestUpdates(page) {
    return await this.fetchList(this.listingUrl("latest", page, ""), "div.j_category_wrapper li.fl a.g_thumb", false);
  }

  async search(query, page, filters) {
    return await this.fetchList(this.listingUrl("search", page, query), "li a.g_thumb", true);
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = doc.select("div.g_col h2").text.trim();
    const description = doc.select("div.g_txt_over p.c_000").text.trim();
    const author = doc.select("p.ell a.c_primary").text.trim();

    const coverNode = doc.selectFirst("i.g_thumb img:first-child");
    const rawCover = coverNode ? (coverNode.attr("src") || "") : "";
    const cover = rawCover ? "http:" + rawCover.replace(/^https?:/, "") : "";

    const chapterUrl = url.replace(/\/$/, "") + "/catalog";
    const chapterDoc = await this.requestDoc(chapterUrl, this.getHeaders(chapterUrl));
    const chapters = [];
    chapterDoc.select(".volume-item li a").forEach((element) => {
      const href = element.getHref || element.attr("href") || "";
      if (!href) return;
      const svg = element.selectFirst("svg");
      const locked = svg && svg.attr("class") ? "\uD83D\uDD12 " : "";
      const dateNode = element.selectFirst(".oh small");
      chapters.push({
        name: locked + (element.attr("title") || ""),
        url: this.absolute(href),
        scanlator: "",
        dateUpload: parseChapterDate(dateNode ? dateNode.text : "")
      });
    });

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author,
      genre: [],
      status: 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("div.cha-tit");
    const contentNode = doc.selectFirst("div.cha-content");
    const title = titleNode ? "<h3>" + titleNode.text.trim() + "</h3>" : "";
    return title + (contentNode ? contentNode.outerHtml : "");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("Please report") && !line.includes("adsbygoogle"))
      .join("\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { name: "Latest Novel", value: "latest_novel" },
          { name: "Latest Fanfic", value: "latest_fanfic" },
          { name: "Popular Novel", value: "popular_novel" },
          { name: "Popular Fanfic", value: "popular_fanfic" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
