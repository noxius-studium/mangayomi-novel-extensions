const mangayomiSources = [
  {
    "name": "ChrysanthemumGarden",
    "id": 265707509,
    "baseUrl": "https://chrysanthemumgarden.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://chrysanthemumgarden.com/",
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
    "pkgPath": "novel/src/en/chrysanthemumgarden_ireader.js"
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

  async cgList(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select("article").forEach((item) => {
      const genreNode = item.selectFirst("div.series-genres > a");
      if (genreNode && /Manhua/i.test(this.txt(genreNode))) return;
      const linkNode = item.selectFirst("h2.novel-title > a");
      if (!linkNode) return;
      const href = linkNode.getHref || this.attr(linkNode, "href");
      const name = this.txt(linkNode);
      if (!href || !name) return;
      const coverNode = item.selectFirst("div.novel-cover > img");
      const imageUrl = this.coverUrl(coverNode ? this.attr(coverNode, "data-breeze") : "");
      list.push({ name, link: this.absolute(href), imageUrl });
    });
    return { list, hasNextPage: list.length > 0 };
  }

  async getPopular(page) {
    const url = this.source.baseUrl + (page === 1 ? "/books/" : "/books/page/" + page + "/");
    return await this.cgList(url);
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl + (page === 1 ? "/books/" : "/books/page/" + page + "/");
    return await this.cgList(url);
  }

  async search(query, page, filters) {
    if (page === 1 && query) {
      const url = this.source.baseUrl + "/wp-json/cg/novels";
      const data = await this.jsonGet(url);
      const list = [];
      if (Array.isArray(data)) {
        data.forEach((novel) => {
          const name = novel && novel.name ? String(novel.name) : "";
          const link = novel && novel.link ? String(novel.link) : "";
          if (!name || !link) return;
          if (name.toLowerCase().indexOf(String(query).toLowerCase()) < 0) return;
          list.push({ name, link: this.absolute(link), imageUrl: "" });
        });
      }
      return { list, hasNextPage: false };
    }
    return await this.getPopular(page);
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const cleaned = new Document(String(doc.html).replace(
      /<span[^>]*class=["'][^"']*novel-raw-title[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, ""));
    const name = this.txt(cleaned.selectFirst("h1.novel-title"));
    const coverNode = cleaned.selectFirst("div.novel-cover > img");
    const cover = this.coverUrl(coverNode ? this.attr(coverNode, "data-breeze") : "");
    const description = cleaned.select("div.entry-content > p").map((node) => this.txt(node)).join("\n\n");
    const info = cleaned.selectFirst("div.novel-info");
    const infoHtml = info ? info.html : "";
    const authorMatch = String(infoHtml).match(/Author:\s*([^<]*)<br>/i);
    const author = authorMatch ? authorMatch[1].trim() : "";
    const genres = [];
    cleaned.select("div.series-genres > a").forEach((node) => genres.push(this.txt(node)));
    cleaned.select("a.series-tag").forEach((node) => {
      const value = this.txt(node).split("(")[0].trim();
      if (value) genres.push(value);
    });

    const chapters = [];
    cleaned.select("div.chapter-item > a").forEach((node) => {
      const href = node.getHref || this.attr(node, "href");
      if (!href) return;
      chapters.push({
        name: this.txt(node) || "Chapter",
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });

    return {
      name: name || this.txt(doc.selectFirst("h1.novel-title")),
      link: url,
      imageUrl: cover,
      description,
      author,
      genre: genres.filter(Boolean),
      status: 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("div#novel-content");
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
