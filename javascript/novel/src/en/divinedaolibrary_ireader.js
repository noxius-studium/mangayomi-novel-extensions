const mangayomiSources = [
  {
    "name": "DivineDaoLibrary",
    "id": 506507488,
    "baseUrl": "https://www.divinedaolibrary.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.divinedaolibrary.com/",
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
    "pkgPath": "novel/src/en/divinedaolibrary_ireader.js"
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

  async fetchAllNovels() {
    const url = this.source.baseUrl + "/novels";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select(".entry-content ul").forEach((ul) => {
      ul.select("a").forEach((anchor) => {
        const href = this.attr(anchor, "href");
        const name = this.txt(anchor);
        if (!href || !name || href.indexOf(this.source.baseUrl) !== 0) return;
        const path = String(href).replace(this.source.baseUrl, "").replace(/^\/+|\/+$/g, "");
        if (path) list.push({ name, link: this.absolute(path), imageUrl: "" });
      });
    });
    return { list, hasNextPage: false };
  }

  async getPopular(page) {
    if (page > 1) return { list: [], hasNextPage: false };
    return await this.fetchAllNovels();
  }

  async getLatestUpdates(page) {
    if (page > 1) return { list: [], hasNextPage: false };
    return await this.fetchAllNovels();
  }

  async search(query, page, filters) {
    if (page > 1) return { list: [], hasNextPage: false };
    const result = await this.fetchAllNovels();
    if (!query) return result;
    const lower = String(query).toLowerCase();
    return {
      list: result.list.filter((item) => item.name.toLowerCase().indexOf(lower) >= 0),
      hasNextPage: false
    };
  }

  async wpPage(slug) {
    const url = this.source.baseUrl + "/wp-json/wp/v2/pages?slug=" + encodeURIComponent(slug);
    const data = await this.jsonGet(url);
    return Array.isArray(data) && data.length ? data[0] : null;
  }

  rendered(obj, field) {
    if (!obj || !obj[field]) return "";
    const value = obj[field].rendered;
    return value ? String(value) : "";
  }

  async getDetail(url) {
    const slug = this.slugFromUrl(url);
    const page = await this.wpPage(slug);
    if (!page) {
      return {
        name: slug,
        link: url,
        imageUrl: "",
        description: "",
        author: "",
        genre: [],
        status: 5,
        chapters: []
      };
    }
    const name = this.rendered(page, "title") || slug;
    const contentHtml = this.rendered(page, "content");
    const excerptHtml = this.rendered(page, "excerpt");
    const contentDoc = new Document(contentHtml);
    const excerptDoc = new Document(excerptHtml);
    const image = contentDoc.selectFirst("img");
    let cover = "";
    if (image) cover = this.coverUrl(this.attr(image, "data-lazy-src") || this.attr(image, "src"));
    const heading = contentDoc.selectFirst("h3");
    const author = this.txt(heading).replace(/^Author:\s*/i, "");
    const summaryParagraph = excerptDoc.selectFirst("p");
    const description = this.txt(summaryParagraph).replace(/^.+Description\s*/i, "");

    const chapters = await this.buildChapters(slug, contentDoc);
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

  async buildChapters(slug, contentDoc) {
    const chapters = [];
    contentDoc.select("li > span > a").forEach((anchor) => {
      const href = this.attr(anchor, "href");
      const name = this.txt(anchor);
      if (!href || !name || href.indexOf(this.source.baseUrl) !== 0) return;
      const path = String(href).replace(this.source.baseUrl, "").replace(/^\/+|\/+$/g, "");
      if (path) chapters.push({ name, link: this.absolute(path), imageUrl: "" });
    });
    let latest = null;
    try {
      const categoryUrl = this.source.baseUrl + "/wp-json/wp/v2/categories?slug=" + encodeURIComponent(slug);
      const categories = await this.jsonGet(categoryUrl);
      if (Array.isArray(categories) && categories.length) {
        const postsUrl = this.source.baseUrl + "/wp-json/wp/v2/posts?categories=" +
          categories[0].id + "&per_page=1";
        const posts = await this.jsonGet(postsUrl);
        if (Array.isArray(posts) && posts.length) latest = posts[0].slug || null;
      }
    } catch (error) {
      latest = null;
    }
    let filtered = chapters;
    if (latest) {
      for (let i = 0; i < chapters.length; i++) {
        if (this.slugFromUrl(chapters[i].link) === latest) {
          filtered = chapters.slice(0, i + 1);
          break;
        }
      }
    }
    return filtered.map((chapter) => ({
      name: chapter.name,
      url: chapter.link,
      scanlator: "",
      dateUpload: "0"
    }));
  }

  async getHtmlContent(name, url) {
    const slug = this.slugFromUrl(url);
    const postUrl = this.source.baseUrl + "/wp-json/wp/v2/posts?slug=" + encodeURIComponent(slug);
    const data = await this.jsonGet(postUrl);
    if (!Array.isArray(data) || !data.length) return "<p>Error: Chapter not found</p>";
    const title = this.rendered(data[0], "title");
    const content = this.rendered(data[0], "content");
    return "<h1>" + title + "</h1>" + content;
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
