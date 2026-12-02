const mangayomiSources = [
  {
    "name": "DreamBigTL",
    "id": 231388221,
    "baseUrl": "https://www.dreambigtl.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.dreambigtl.com/",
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
    "pkgPath": "novel/src/en/dreambigtl_ireader.js"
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

  async dreamList(endpoint, page) {
    const url = this.source.baseUrl + endpoint;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select(".blog-posts.index-post-wrap .blog-post.hentry.index-post").forEach((item) => {
      const linkNode = item.selectFirst(".entry-title a");
      if (!linkNode) return;
      const name = this.txt(linkNode);
      const href = linkNode.getHref || this.attr(linkNode, "href");
      const coverNode = item.selectFirst(".entry-image");
      const imageUrl = this.coverUrl(coverNode ? this.attr(coverNode, "data-image") : "");
      if (name && href) list.push({ name, link: this.absolute(href), imageUrl });
    });
    return { list, hasNextPage: false };
  }

  async getPopular(page) {
    return await this.dreamList("/search/label/New%20Novels", page);
  }

  async getLatestUpdates(page) {
    return await this.dreamList("/search/label/Ongoing%20Novels", page);
  }

  async search(query, page, filters) {
    if (!query) return await this.dreamList("/search/label/New%20Novels", page);
    return await this.dreamList("/search?q=" + encodeURIComponent(query), page);
  }

  dreamChapters(doc) {
    const chapters = [];
    doc.select(".chapter-panel").forEach((panel) => {
      const summary = panel.selectFirst("summary");
      if (!summary || this.txt(summary) !== "Free Tier") return;
      panel.select("ul li a").forEach((node) => {
        const href = node.getHref || this.attr(node, "href");
        const name = this.txt(node);
        if (href && name) chapters.push({ name, link: this.absolute(href), imageUrl: "" });
      });
    });
    if (chapters.length === 0) {
      const match = String(doc.html).match(
        /<(?:h2|span)[^>]*>\s*List of Chapters\s*<\/(?:h2|span)>\s*<ul[^>]*>([\s\S]*?)<\/ul>/i);
      if (match) {
        const ulDoc = new Document("<ul>" + match[1] + "</ul>");
        ulDoc.select("li a").forEach((node) => {
          const href = node.getHref || this.attr(node, "href");
          const name = this.txt(node);
          if (href && name) chapters.push({ name, link: this.absolute(href), imageUrl: "" });
        });
      }
    }
    if (chapters.length === 0) {
      doc.select(".chapter-panel ul li a").forEach((node) => {
        const href = node.getHref || this.attr(node, "href");
        const name = this.txt(node);
        if (href && name) chapters.push({ name, link: this.absolute(href), imageUrl: "" });
      });
    }
    chapters.reverse();
    return chapters.map((chapter) => ({
      name: chapter.name,
      url: chapter.link,
      scanlator: "",
      dateUpload: "0"
    }));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = this.txt(doc.selectFirst("h1.entry-title"));
    const coverNode = doc.selectFirst(".post-body img");
    const cover = this.coverUrl(coverNode ? this.attr(coverNode, "src") : "");
    const description = this.txt(doc.selectFirst(".post-body p:first-child"));
    const body = doc.selectFirst(".post-body");
    const status = /completed/i.test(this.txt(body)) ? 1 : 0;
    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author: "",
      genre: [],
      status,
      chapters: this.dreamChapters(doc)
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst(".post-body");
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
