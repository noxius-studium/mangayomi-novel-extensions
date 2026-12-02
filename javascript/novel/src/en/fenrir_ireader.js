const mangayomiSources = [
  {
    "name": "Fenrir",
    "id": 3032641076,
    "baseUrl": "https://fenrirealm.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://fenrirealm.com/",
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
    "pkgPath": "novel/src/en/fenrir_ireader.js"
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

  async fenrirList(url) {
    const data = await this.jsonGet(url);
    const list = [];
    const items = data && Array.isArray(data.data) ? data.data : [];
    items.forEach((novel) => {
      if (!novel || !novel.slug) return;
      const cover = novel.cover ? this.absolute(novel.cover) : "";
      list.push({
        name: String(novel.title || ""),
        link: this.absolute("/series/" + novel.slug),
        imageUrl: cover
      });
    });
    return { list, hasNextPage: list.length > 0 };
  }

  async getPopular(page) {
    return await this.fenrirList(this.source.baseUrl +
      "/api/series/filter?page=" + page + "&per_page=20&status=any&order=popular");
  }

  async getLatestUpdates(page) {
    return await this.fenrirList(this.source.baseUrl +
      "/api/series/filter?page=" + page + "&per_page=20&status=any&order=latest");
  }

  async search(query, page, filters) {
    if (!query) return await this.getPopular(page);
    return await this.fenrirList(this.source.baseUrl +
      "/api/series/filter?page=" + page + "&per_page=20&search=" + encodeURIComponent(query));
  }

  fenrirStatus(value) {
    const text = String(value || "").toLowerCase();
    if (text === "ongoing") return 0;
    if (text === "completed") return 1;
    return 5;
  }

  async getDetail(url) {
    const slug = this.slugFromUrl(url).split("/").filter(Boolean)[1] || "";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = this.txt(doc.selectFirst("h1.my-2"));
    const coverNode = doc.selectFirst("img.rounded-md");
    const cover = this.coverUrl(coverNode ? this.attr(coverNode, "src") : "");
    const author = this.txt(doc.selectFirst("div.flex-1 > div.mb-3 > a.inline-flex"));
    const description = doc.select("div.overflow-hidden.transition-all p")
      .map((node) => this.txt(node)).filter(Boolean).join("\n\n");
    const genres = doc.select("div.flex-1 > div.flex > a")
      .map((node) => this.txt(node)).filter(Boolean);
    const status = this.fenrirStatus(
      this.txt(doc.selectFirst("div.flex-1 > div.mb-3 > span.rounded-md")));

    const api = this.source.baseUrl + "/api/novels/chapter-list/" + encodeURIComponent(slug);
    const items = await this.jsonGet(api);
    const chapters = [];
    if (Array.isArray(items)) {
      items.forEach((chapter) => {
        if (!chapter || chapter.number == null) return;
        const number = Number(chapter.number);
        const locked = !!(chapter.locked && chapter.locked.price != null);
        const group = chapter.group || {};
        let chapterName = (locked ? "🔒 " : "") +
          (group.index != null ? "Vol " + group.index + " " : "") +
          "Chapter " + number;
        const title = chapter.title ? String(chapter.title).trim() : "";
        if (title && title !== "Chapter " + number) {
          chapterName += " - " + title.replace(/^chapter [0-9]+ . /i, "");
        }
        let path = "/series/" + slug;
        if (group.slug) path += "/" + group.slug;
        path += "/chapter-" + number;
        chapters.push({
          name: chapterName,
          url: this.absolute(path),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    chapters.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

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
    const node = doc.selectFirst('[id^="reader-area-"]');
    if (!node) return "";
    return String(node.html)
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "");
  }

  cleanHtmlContent(html) {
    const doc = new Document("<div>" + String(html || "") + "</div>");
    const root = doc.selectFirst("div");
    let parts = root
      ? root.select("p, div.paragraph, div.text").map((node) => this.txt(node)).filter(Boolean)
      : [];
    if (parts.length === 0) parts = this.paragraphs(html);
    return parts.join("\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
