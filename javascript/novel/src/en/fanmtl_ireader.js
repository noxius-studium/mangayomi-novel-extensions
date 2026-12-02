const mangayomiSources = [
  {
    "name": "fanmtl",
    "id": 3945075354,
    "baseUrl": "https://www.fanmtl.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.fanmtl.com/",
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
    "pkgPath": "novel/src/en/fanmtl_ireader.js"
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

  async fanList(endpoint, page) {
    const number = String(Math.max(0, Number(page || 1) - 1));
    const url = this.source.baseUrl + endpoint.replace("{page}", number);
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select("ul > li").forEach((item) => {
      const nameNode = item.selectFirst("h4");
      const linkNode = item.selectFirst("a");
      if (!nameNode || !linkNode) return;
      const name = this.txt(nameNode);
      const href = linkNode.getHref || this.attr(linkNode, "href");
      const coverNode = item.selectFirst("figure img");
      const imageUrl = this.coverUrl(coverNode ? this.attr(coverNode, "src") : "");
      if (name && href) list.push({ name, link: this.absolute(href), imageUrl });
    });
    return { list, hasNextPage: page < 100 && list.length > 0 };
  }

  async getPopular(page) {
    return await this.fanList("/list/all/all-onclick-{page}.html", page);
  }

  async getLatestUpdates(page) {
    return await this.fanList("/list/all/all-newstime-{page}.html", page);
  }

  async search(query, page, filters) {
    if (!query) return await this.getLatestUpdates(page);
    const url = this.source.baseUrl +
      "/e/search/index.php?show=title&tempid=1&tbname=news&keyboard=" +
      encodeURIComponent(query);
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select("li.novel-item").forEach((item) => {
      const linkNode = item.selectFirst("a");
      if (!linkNode) return;
      const name = this.attr(linkNode, "title") || this.txt(linkNode);
      const href = linkNode.getHref || this.attr(linkNode, "href");
      const coverNode = item.selectFirst(".cover-wrap img");
      const imageUrl = this.coverUrl(coverNode ? this.attr(coverNode, "data-src") : "");
      if (name && href) list.push({ name, link: this.absolute(href), imageUrl });
    });
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = this.txt(doc.selectFirst("h1"));
    const coverNode = doc.selectFirst("figure img");
    const cover = this.coverUrl(coverNode ? this.attr(coverNode, "src") : "");
    let author = "";
    doc.select("div").forEach((node) => {
      if (author) return;
      const text = this.txt(node);
      if (/^Author\s*[:：]/i.test(text) && text.length < 200) {
        author = text.replace(/^Author\s*[:：]\s*/i, "");
      }
    });
    const genres = doc.select("ul li a[href*='/list/']")
      .map((node) => this.txt(node)).filter(Boolean);
    const descNode = doc.selectFirst(".summary .content") || doc.selectFirst(".description");
    const description = this.txt(descNode);
    let status = 5;
    doc.select("strong").forEach((node) => {
      const text = this.txt(node);
      if (/completed/i.test(text)) status = 1;
      else if (/ongoing/i.test(text) && status !== 1) status = 0;
    });

    const chapters = [];
    doc.select("ul > li > a[href*='_']").forEach((node) => {
      const href = node.getHref || this.attr(node, "href");
      if (!href) return;
      const titleNode = node.selectFirst("strong");
      chapters.push({
        name: this.txt(titleNode) || this.txt(node),
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });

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
    return doc.select("article > div > div > p").map((node) => node.outerHtml).join("\n");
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
