const mangayomiSources = [
  {
    "name": "ReadFrom",
    "id": 1432987496,
    "baseUrl": "https://readfrom.net",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://readfrom.net/",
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
    "notes": "Ported from IReader. Search-derived metadata and pagination-based chapters.",
    "pkgPath": "novel/src/en/readfrom_ireader.js"
  }
];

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

  async requestPostText(url, headers, body) {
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

  link(node) {
    if (!node) return "";
    const href = node.getHref || node.attr("href") || "";
    return this.absolute(typeof href === "string" ? href : String(href));
  }

  parseDate(value) {
    const text = String(value || "").trim();
    if (!text) return "0";
    const relative = text.match(/(\d+)\s*(second|sec|minute|min|hour|day|week|month|year)s?\s*ago/i);
    if (relative) {
      const amount = parseInt(relative[1], 10);
      const unit = relative[2].toLowerCase();
      const factors = { second: 1000, sec: 1000, minute: 60000, min: 60000, hour: 3600000, day: 86400000, week: 604800000, month: 2592000000, year: 31536000000 };
      return String(Date.now() - amount * (factors[unit] || 0));
    }
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? String(parsed) : "0";
  }

  parseList(doc, selector) {
    const list = [];
    doc.select(selector).forEach((item) => {
      const titleNode = item.selectFirst("h2.title");
      const linkNode = item.selectFirst("h2.title > a");
      if (!titleNode || !linkNode) return;
      const coverNode = item.selectFirst("img");
      list.push({
        name: String(titleNode.text || "").trim(),
        link: this.link(linkNode),
        imageUrl: coverNode ? this.absolute(coverNode.attr("src") || "") : ""
      });
    });
    return list;
  }

  async getPopular(page) {
    const slug = "/allbooks/page/" + page + "/";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, "#dle-content > article.box");
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    if (page > 1) return { list: [], hasNextPage: false };
    const slug = "/build_in_search/?q=" + encodeURIComponent(query || "");
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, "div.text > article.box");
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("center > h2.title");
    const coverNode = doc.selectFirst("article.box > div > center > div > a > img");
    let name = titleNode ? String(titleNode.text || "").split(", \n\n")[0].trim() : "";

    const searchUrl = this.source.baseUrl + "/build_in_search/?q=" + encodeURIComponent(name);
    const searchDoc = await this.requestDoc(searchUrl, this.getHeaders(searchUrl));
    let description = "";
    let author = "";
    const genre = [];
    const articles = searchDoc.select("div.text > article.box");
    for (let i = 0; i < articles.length; i++) {
      const article = articles[i];
      const linkNode = article.selectFirst("h2.title > a");
      const href = linkNode ? linkNode.getHref || linkNode.attr("href") || "" : "";
      if (!href.includes(url.replace(this.source.baseUrl + "/", ""))) continue;
      const summaryNode = article.selectFirst("div.text5");
      if (summaryNode) {
        description = String(summaryNode.text || "").trim();
      }
      const metaLinks = article.select("h5.title > a");
      metaLinks.forEach((node) => {
        const title = node.attr("title") || "";
        if (title.startsWith("Book author - ") && !author) author = node.text;
        if (title.startsWith("Genre - ")) genre.push(node.text);
      });
      break;
    }

    const chapters = [{
      name: "1",
      url,
      scanlator: "",
      dateUpload: "0"
    }];
    const pagesDiv = doc.selectFirst("div.pages");
    if (pagesDiv) {
      pagesDiv.select("> a").forEach((node) => {
        const href = node.getHref || node.attr("href") || "";
        if (!href) return;
        chapters.push({
          name: String(node.text || "").trim() || "Chapter",
          url: this.absolute(href),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    return {
      name,
      link: url,
      imageUrl: coverNode ? this.absolute(coverNode.attr("src") || "") : "",
      description,
      author,
      genre,
      status: 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#textToRead");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<span[^>]*>\s*<\/span>/gi, "")
      .replace(/<center[\s\S]*?<\/center>/gi, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/>\s+</g, ">\n<")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
