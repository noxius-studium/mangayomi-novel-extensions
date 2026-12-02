const mangayomiSources = [
  {
    "name": "FenrirRealm",
    "id": 117521595,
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
    "pkgPath": "novel/src/en/fenrirrealm_ireader.js"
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
    const obj = await this.jsonGet(url);
    const list = [];
    const data = obj && Array.isArray(obj.data) ? obj.data : [];
    data.forEach((novel) => {
      if (!novel || !novel.slug) return;
      const cover = novel.cover ? this.absolute(novel.cover) : "";
      list.push({
        name: String(novel.title || ""),
        link: this.absolute("/series/" + novel.slug),
        imageUrl: cover
      });
    });
    return { list, hasNextPage: list.length >= 20 };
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
    const sortValues = ["popular", "latest", "updated"];
    const index = filters && filters[0] ? (filters[0].state || 0) : 0;
    const sortBy = sortValues[index] || "popular";
    let url = this.source.baseUrl +
      "/api/series/filter?page=" + page + "&per_page=20&status=any&order=" + sortBy;
    if (query) url += "&search=" + encodeURIComponent(query);
    return await this.fenrirList(url);
  }

  async getDetail(url) {
    const slug = this.slugFromUrl(url).split("/").filter(Boolean)[1] || "";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = this.txt(doc.selectFirst("h1.my-2"));
    const description = doc.select("div.overflow-hidden.transition-all p")
      .map((node) => this.txt(node)).filter(Boolean).join("\n\n");
    const author = this.txt(doc.selectFirst("div.flex-1 > div.mb-3 > a.inline-flex"));
    const genres = doc.select("div.flex-1 > div.flex > a")
      .map((node) => this.txt(node)).filter(Boolean);
    const statusText = this.txt(doc.selectFirst("div.flex-1 > div.mb-3 > span.rounded-md"));
    const status = /completed/i.test(statusText) ? 1 : /ongoing/i.test(statusText) ? 0 : 5;

    let cover = "";
    try {
      const raw = await this.requestText(url, this.getHeaders(url));
      const match = String(raw).match(/,cover:"storage\/(.+?)",cover_data_url/);
      if (match) cover = this.absolute("storage/" + match[1]);
    } catch (error) {
      cover = "";
    }

    const api = this.source.baseUrl + "/api/novels/chapter-list/" + encodeURIComponent(slug);
    const items = await this.jsonGet(api);
    const chapters = [];
    const sortKeys = [];
    if (Array.isArray(items)) {
      items.forEach((item) => {
        if (!item || item.number == null) return;
        const number = Number(item.number);
        const group = item.group || {};
        const locked = !!(item.locked && item.locked.price != null);
        let chapterName = (locked ? "🔒 " : "") +
          (group.index != null ? "Vol " + group.index + " " : "") +
          "Chapter " + number;
        const title = item.title ? String(item.title).trim() : "";
        if (title && title.toLowerCase() !== ("chapter " + number).toLowerCase()) {
          chapterName += " - " + title.replace(/^chapter [0-9]+ . /i, "");
        }
        let path = slug;
        if (group.slug) path += "/" + group.slug;
        path += "/chapter-" + number;
        chapters.push({
          name: chapterName,
          url: this.absolute("/series/" + path),
          scanlator: "",
          dateUpload: "0"
        });
        sortKeys.push(number + (group.index || 0) * 1000000000000);
      });
    }
    const order = chapters.map((chapter, index) => index).sort((a, b) => sortKeys[a] - sortKeys[b]);
    const ordered = order.map((index) => chapters[index]);

    return {
      name,
      link: url,
      imageUrl: cover,
      description,
      author,
      genre: genres,
      status,
      chapters: ordered
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst('[id^="reader-area-"]');
    return node ? node.html : "";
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
          { name: "Popular", value: "popular" },
          { name: "Latest", value: "latest" },
          { name: "Updated", value: "updated" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
