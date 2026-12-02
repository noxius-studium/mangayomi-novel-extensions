const mangayomiSources = [
  {
    "name": "AllNovelFull",
    "id": 1717506898,
    "baseUrl": "https://allnovelfull.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://allnovelfull.com/",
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
    "notes": "Behavioral port from IReader with local exponential-backoff retries and rate-limit detection.",
    "pkgPath": "novel/src/en/allnovelfull_ireader.js"
  }
];

// Standalone Mangayomi extensions have no module imports, so retry helpers live here.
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
      "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36"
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

  async requestPostText(url, body, headers) {
    return await cfRetry(async () => {
      const response = await this.client.post(url, headers || this.getHeaders(url), body);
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
    return new Document(await this.requestText(url, headers || this.getHeaders(url)));
  }

  async jsonGet(url) {
    return JSON.parse(await this.requestText(url, this.getHeaders(url)));
  }

  absolute(href) {
    if (!href) return "";
    const value = String(href);
    if (/^https?:\/\//i.test(value)) return value;
    if (value.indexOf("//") === 0) return "https:" + value;
    if (value.charAt(0) === "#" || /^javascript:/i.test(value)) return "";
    return this.source.baseUrl + (value.charAt(0) === "/" ? value : "/" + value);
  }

  txt(node) {
    return node ? String(node.text == null ? "" : node.text).trim() : "";
  }

  attr(node, name) {
    return node ? String(node.attr(name) || "") : "";
  }

  coverUrl(raw) {
    if (!raw) return "";
    const value = String(raw);
    if (value.indexOf("//") === 0) return "https:" + value;
    return value;
  }

  statusFromText(text) {
    const value = String(text || "");
    if (/completed|complete/i.test(value)) return 1;
    if (/ongoing|in progress/i.test(value)) return 0;
    return 5;
  }

  stripTags(html) {
    return String(html == null ? "" : html)
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .trim();
  }

  paragraphs(html) {
    return String(html == null ? "" : html)
      .split(/<br\s*\/?>|<\/p>|\r?\n/i)
      .map((part) => this.stripTags(part))
      .filter((part) => part.length > 0);
  }

  slugFromUrl(url) {
    return String(url || "")
      .replace(this.source.baseUrl, "")
      .replace(/^\/+|\/+$/g, "");
  }

  async listPage(endpoint, page) {
    const url = this.source.baseUrl + endpoint.replace("{page}", String(page));
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select(".list-truyen .row").forEach((item) => {
      const linkNode = item.selectFirst("h3.truyen-title > a");
      if (!linkNode) return;
      const name = this.txt(linkNode);
      const link = this.absolute(linkNode.getHref || linkNode.attr("href"));
      const coverNode = item.selectFirst("img.cover") || item.selectFirst("img");
      const imageUrl = this.coverUrl(coverNode ? this.attr(coverNode, "src") : "");
      if (name && link) list.push({ name, link, imageUrl });
    });
    return { list, hasNextPage: list.length > 0 && page < 61 };
  }

  async getPopular(page) {
    return await this.listPage("/most-popular?page={page}", page);
  }

  async getLatestUpdates(page) {
    return await this.listPage("/most-popular?page={page}", page);
  }

  async search(query, page, filters) {
    const url = this.source.baseUrl + "/search?keyword=" + encodeURIComponent(query || "");
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select("div.col-truyen-main > div.list-truyen > .row").forEach((item) => {
      const linkNode = item.selectFirst("h3.truyen-title > a");
      if (!linkNode) return;
      const name = this.txt(linkNode);
      const link = this.absolute(linkNode.getHref || linkNode.attr("href"));
      const coverNode = item.selectFirst("img");
      const imageUrl = this.coverUrl(coverNode ? this.attr(coverNode, "src") : "");
      if (name && link) list.push({ name, link, imageUrl });
    });
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const img = doc.selectFirst("div.book > img");
    const name = this.attr(img, "alt");
    const cover = this.coverUrl(this.attr(img, "src"));
    const description = this.txt(doc.selectFirst("div.desc-text"));
    const author = this.txt(doc.selectFirst("div.col-xs-12.col-sm-4.col-md-4.info-holder > div.info > div:nth-child(1) > a"));
    const genres = doc
      .select("div.col-xs-12.col-sm-4.col-md-4.info-holder > div.info > div:nth-child(2) > a")
      .map((item) => this.txt(item))
      .filter(Boolean);
    const status = this.statusFromText(this.txt(doc.selectFirst("div.info > div > h3")));

    let chapterDoc = doc;
    const rating = doc.selectFirst("#rating");
    const novelId = this.attr(rating, "data-novel-id");
    if (novelId) {
      const api = this.source.baseUrl + "/ajax/chapter-option?novelId=" + encodeURIComponent(novelId);
      chapterDoc = await this.requestDoc(api, this.getHeaders(api));
    }

    const chapters = [];
    chapterDoc.select("select > option").forEach((option) => {
      const href = this.attr(option, "value");
      if (!href) return;
      chapters.push({
        name: this.txt(option),
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    chapters.reverse();

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author,
      genre: genres,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#chapter-content");
    return node ? node.html : "";
  }

  cleanHtmlContent(html) {
    return this.paragraphs(html).join("\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
