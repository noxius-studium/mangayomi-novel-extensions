const mangayomiSources = [
  {
    "name": "FictionZone",
    "id": 1163907800,
    "baseUrl": "https://fictionzone.net",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://fictionzone.net/",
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
    "pkgPath": "novel/src/en/fictionzone_ireader.js"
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

  async getData(path) {
    const headers = this.getHeaders();
    headers["Content-Type"] = "application/json";
    const body = {
      path: path,
      headers: [
        ["content-type", "application/json"],
        ["x-request-time", String(Date.now())]
      ],
      method: "GET"
    };
    const text = await this.requestPostText(
      this.source.baseUrl + "/api/__api_party/fictionzone", body, headers);
    return JSON.parse(text);
  }

  coverFor(image) {
    if (!image) return "";
    const value = String(image).replace(/^\/+/, "").replace(/\.webp$/i, "");
    return "https://cdn.fictionzone.net/insecure/rs:fill:165:250/" + value + ".webp";
  }

  parseNovels(data) {
    const list = [];
    const payload = data && data.data ? data.data : null;
    const novels = payload && Array.isArray(payload.novels) ? payload.novels : [];
    novels.forEach((novel) => {
      if (!novel || !novel.slug) return;
      list.push({
        name: String(novel.title || ""),
        link: this.absolute("novel/" + novel.slug),
        imageUrl: this.coverFor(novel.image || "")
      });
    });
    return list;
  }

  browsePath(page, query, sortBy) {
    if (query) {
      return "/platform/browse?search=" + encodeURIComponent(query) +
        "&page=" + page + "&page_size=20&search_in_synopsis=true" +
        "&sort_by=" + sortBy + "&sort_order=desc&include_genres=true";
    }
    return "/platform/browse?page=" + page + "&page_size=20" +
      "&sort_by=" + sortBy + "&sort_order=desc&include_genres=true";
  }

  async browse(page, query, sortBy) {
    const data = await this.getData(this.browsePath(page, query, sortBy));
    const list = this.parseNovels(data);
    return { list, hasNextPage: list.length >= 20 };
  }

  async getPopular(page) {
    return await this.browse(page, "", "bookmark_count");
  }

  async getLatestUpdates(page) {
    return await this.browse(page, "", "created_at");
  }

  async search(query, page, filters) {
    const index = filters && filters[0] ? (filters[0].state || 0) : 0;
    const sortBy = index === 1 ? "created_at" : "bookmark_count";
    return await this.browse(page, query, sortBy);
  }

  async getDetail(url) {
    const parts = this.slugFromUrl(url).split("/").filter(Boolean);
    const slug = parts[0] === "novel" ? parts[1] : parts[0];
    const data = await this.getData("/platform/novel-details?slug=" + encodeURIComponent(slug || ""));
    const novel = data && data.data ? data.data : null;
    if (!novel) {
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
    const genres = [];
    if (Array.isArray(novel.genres)) {
      novel.genres.forEach((item) => { if (item && item.name) genres.push(String(item.name)); });
    }
    if (Array.isArray(novel.tags)) {
      novel.tags.forEach((item) => { if (item && item.name) genres.push(String(item.name)); });
    }
    let author = "";
    if (Array.isArray(novel.contributors)) {
      novel.contributors.forEach((person) => {
        if (!person || person.role !== "author") return;
        author = person.display_name ? String(person.display_name) : "";
      });
    }
    const status = novel.status === 1 ? 0 : novel.status === 0 ? 1 : 5;

    const chaptersData = await this.getData("/platform/chapter-lists?novel_id=" +
      encodeURIComponent(novel.id == null ? "" : novel.id));
    const chapters = [];
    const payload = chaptersData && chaptersData.data ? chaptersData.data : null;
    const items = payload && Array.isArray(payload.chapters) ? payload.chapters : [];
    items.forEach((chapter) => {
      if (!chapter || chapter.chapter_id == null) return;
      chapters.push({
        name: String(chapter.title || "Chapter"),
        url: this.absolute("novel/" + slug + "/" + chapter.chapter_id),
        scanlator: "",
        dateUpload: "0"
      });
    });

    return {
      name: String(novel.title || slug),
      link: url,
      imageUrl: this.coverFor(novel.image || ""),
      description: String(novel.synopsis || ""),
      author,
      genre: genres,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const parts = this.slugFromUrl(url).split("/").filter(Boolean);
    const slug = parts[0] === "novel" ? parts[1] : parts[0];
    const chapterId = parts[2] || "";
    const details = await this.getData("/platform/novel-details?slug=" + encodeURIComponent(slug || ""));
    const novel = details && details.data ? details.data : null;
    const novelId = novel && novel.id != null ? novel.id : "";
    const contentData = await this.getData("/platform/chapter-content?novel_id=" +
      encodeURIComponent(String(novelId)) + "&chapter_id=" + encodeURIComponent(chapterId));
    const payload = contentData && contentData.data ? contentData.data : null;
    const content = payload && payload.content ? String(payload.content) : "";
    return content.split("\n").map((line) => "<p>" + line.trim() + "</p>").join("");
  }

  cleanHtmlContent(html) {
    return this.paragraphs(html).join("\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort By",
        state: 0,
        values: [
          { name: "Bookmarks", value: "bookmark_count" },
          { name: "Latest", value: "created_at" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
