const mangayomiSources = [
  {
    "name": "CrimsonScrolls",
    "id": 123415151,
    "baseUrl": "https://crimsonscrolls.net",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://crimsonscrolls.net/",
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
    "pkgPath": "novel/src/en/crimsonscrolls_ireader.js"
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

  async queryApi(action, params) {
    let form = "action=" + encodeURIComponent(action);
    const keys = Object.keys(params || {});
    for (const key of keys) {
      form += "&" + encodeURIComponent(key) + "=" + encodeURIComponent(String(params[key]));
    }
    const headers = this.getHeaders();
    headers["Content-Type"] = "application/x-www-form-urlencoded; charset=UTF-8";
    const body = await this.requestPostText(
      this.source.baseUrl + "/wp-admin/admin-ajax.php", form, headers);
    const parsed = JSON.parse(body);
    return new Document("<html>" + (parsed && parsed.html ? parsed.html : "") + "</html>");
  }

  parseNovels(doc) {
    const list = [];
    doc.select("a.live-search-item, div.novel-list-card").forEach((element) => {
      const titleNode = element.selectFirst("div.live-search-title, h3.novel-title");
      const name = this.txt(titleNode).replace(/\s+/g, " ");
      if (!name) return;
      const coverNode = element.selectFirst("img.live-search-cover, div.novel-cover img");
      const imageUrl = this.coverUrl(coverNode ? this.attr(coverNode, "src") : "");
      const anchor = element.selectFirst("a");
      const href = anchor
        ? (anchor.getHref || this.attr(anchor, "href"))
        : this.attr(element, "href");
      if (!href) return;
      const key = String(href).replace(this.source.baseUrl, "").split("/")[2] || "";
      if (!key) return;
      list.push({ name, link: this.absolute(href), imageUrl });
    });
    return list;
  }

  async getPopular(page) {
    const doc = await this.queryApi("load_novels", { page: page });
    const list = this.parseNovels(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    const doc = await this.queryApi("load_novels", { page: page });
    const list = this.parseNovels(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async search(query, page, filters) {
    if (!query) return await this.getPopular(page);
    const doc = await this.queryApi("live_novel_search", { query: query });
    return { list: this.parseNovels(doc), hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const wrapper = doc.selectFirst("#single-novel-content-wrapper");
    const name = this.txt(wrapper && wrapper.selectFirst("h1.chapter-title"));
    const coverNode = wrapper && wrapper.selectFirst(".single-novel-cover > img");
    const cover = this.coverUrl(coverNode ? this.attr(coverNode, "data-src") : "");
    const description = this.txt(wrapper && wrapper.selectFirst("#synopsis-full"));
    const metaHtml = wrapper ? String(wrapper.html) : "";
    const authorMatch = metaHtml.match(/<strong[^>]*>\s*Author[^<]*<\/strong>\s*([^<]+)/i);
    const author = authorMatch ? authorMatch[1].trim() : "";
    const genreMatch = metaHtml.match(/<strong[^>]*>\s*Genres?[^<]*<\/strong>\s*([^<]+)/i);
    const genres = genreMatch
      ? genreMatch[1].split(",").map((value) => value.trim()).filter(Boolean)
      : [];

    const chapters = [];
    const novelId = this.attr(doc.selectFirst("#chapter-list"), "data-novel");
    if (novelId) {
      const items = await this.fetchCrimsonChapters(novelId, 1);
      items.forEach((chapter, index) => {
        const rawTitle = chapter && chapter.title ? String(chapter.title) : "Chapter " + (index + 1);
        const href = chapter && chapter.url ? String(chapter.url) : "";
        if (!href) return;
        const key = href.replace(this.source.baseUrl, "").split("/")[2] || "";
        if (!key) return;
        const locked = chapter.locked === true;
        chapters.push({
          name: (locked ? "🔒 " : "") + rawTitle,
          url: this.absolute("chapter/" + key),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    if (chapters.length === 0) {
      doc.select("a[href*=/chapter/]").forEach((node) => {
        const href = node.getHref || this.attr(node, "href");
        if (!href) return;
        const key = String(href).replace(this.source.baseUrl, "").split("/")[2] || "";
        if (!key) return;
        chapters.push({
          name: this.txt(node) || "Chapter",
          url: this.absolute("chapter/" + key),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author,
      genre: genres,
      status: 5,
      chapters
    };
  }

  async fetchCrimsonChapters(novelId, page) {
    const url = this.source.baseUrl + "/wp-json/cs/v1/novels/" +
      encodeURIComponent(novelId) + "/chapters?per_page=75&order=asc&page=" + page;
    const obj = await this.jsonGet(url);
    const items = obj && Array.isArray(obj.items) ? obj.items : [];
    const currentPage = obj && obj.page ? Number(obj.page) : page;
    const totalPages = obj && obj.total_pages ? Number(obj.total_pages) : 1;
    if (currentPage < totalPages) {
      return items.concat(await this.fetchCrimsonChapters(novelId, currentPage + 1));
    }
    return items;
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#chapter-display");
    return node ? node.html : "";
  }

  cleanHtmlContent(html) {
    return this.paragraphs(html).filter((line) => !/cs-attrib/i.test(line)).join("\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
