const mangayomiSources = [
{
  "name": "LightNovel.me",
  "id": 1123251640,
  "baseUrl": "https://lightnovels.me",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://lightnovels.me/",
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
  "notes": "Ported from IReader. Next.js JSON API, DateParser-style upload dates, retry logic.",
  "pkgPath": "novel/src/en/lightnovels_ireader.js"
}
];

// Mangayomi extensions are standalone scripts, so retry helpers live here.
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
      Referer: "https://lightnovels.me",
      "cache-control": "max-age=0",
      "User-Agent": "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36"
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

  async requestDoc(url, headers) {
    return new Document(await this.requestText(url, headers));
  }

  absolute(href) {
    if (!href) return "";
    if (href.startsWith("http")) return href;
    if (href.startsWith("//")) return "https:" + href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  apiHeaders() {
    return {
      Referer: "https://lightnovels.me",
      "cache-control": "max-age=0",
      "User-Agent": "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36"
    };
  }

  parseStatus(value) {
    if (value === "Ongoing") return 0;
    if (value === "Completed") return 1;
    return 0;
  }

  parseChapterDate(raw) {
    const text = String(raw || "").trim();
    if (!text) return "0";
    let stamp = 0;
    if (/ago/i.test(text)) {
      const parts = text.toLowerCase().split(/\s+/);
      const value = parseInt(parts[0], 10);
      const unit = parts[1] || "";
      if (!isNaN(value)) {
        const factors = {
          sec: 1000, second: 1000, min: 60000, minute: 60000,
          hour: 3600000, day: 86400000, week: 604800000,
          month: 2592000000, year: 31536000000
        };
        let factor = 0;
        Object.keys(factors).forEach((key) => { if (unit.includes(key)) factor = factors[key]; });
        if (factor) stamp = Date.now() - value * factor;
      }
    } else {
      const iso = text.match(/^\d{4}-\d{2}-\d{2}(?:T.*)?$/);
      if (iso) stamp = Date.parse(text);
      if (!stamp) {
        const monthNames = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
          apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
          sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
          dec: 12, december: 12 };
        const named = text.match(/(\w+)\s+(\d{1,2}),?\s*(\d{4})/);
        if (named && monthNames[named[1].toLowerCase()]) {
          stamp = Date.UTC(Number(named[3]), monthNames[named[1].toLowerCase()] - 1, Number(named[2]));
        }
      }
      if (!stamp) {
        const nums = text.match(/(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4})/);
        if (nums) {
          const a = Number(nums[1]), b = Number(nums[2]), c = Number(nums[3]);
          if (a > 1000) stamp = Date.UTC(a, b - 1, c);
          else if (c > 1000) stamp = Date.UTC(c, a > 12 ? b - 1 : a - 1, a > 12 ? a : b);
        }
      }
    }
    return String(isNaN(stamp) ? 0 : stamp);
  }

  novelFromJson(item) {
    if (!item || !item.novel_slug) return null;
    const name = item.novel_name || "";
    const image = item.novel_image || "";
    let cover = image.startsWith("http") ? image : this.source.baseUrl + image;
    if (cover.startsWith("//")) cover = "https:" + cover;
    return {
      name,
      link: this.source.baseUrl + "/novel" + item.novel_slug,
      imageUrl: cover,
      status: this.parseStatus(item.status)
    };
  }

  async fetchCatalog(url) {
    let payload;
    try {
      payload = JSON.parse(await this.requestText(url, this.apiHeaders()));
    } catch (error) {
      return { list: [], hasNextPage: false };
    }
    const rows = payload && Array.isArray(payload.results) ? payload.results : [];
    const list = rows.map((row) => this.novelFromJson(row)).filter(Boolean)
      .map((item) => ({ name: item.name, link: item.link, imageUrl: item.imageUrl }));
    const index = Number(payload.index) || 0;
    const total = Number(payload.total) || 0;
    return { list, hasNextPage: index < total };
  }

  async getPopular(page) {
    const start = (Math.max(1, Number(page) || 1) - 1) * 20;
    const url = this.source.baseUrl + "/api/novel/latest-release-novel?index=" + start + "&limit=20";
    return await this.fetchCatalog(url);
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page, filters) {
    const text = String(query || "").trim();
    if (!text) {
      const sortIndex = filters && filters[1] ? Number(filters[1].state) || 0 : 0;
      const start = (Math.max(1, Number(page) || 1) - 1) * 20;
      const path = sortIndex === 1 ? "/api/novel/hot-novel?index="
        : sortIndex === 2 ? "/api/novel/completed-novels?index="
          : "/api/novel/latest-release-novel?index=";
      return await this.fetchCatalog(this.source.baseUrl + path + start + "&limit=20");
    }
    const url = this.source.baseUrl + "/api/search?keyword=" + encodeURIComponent(text) + "&index=0&limit=200";
    const result = await this.fetchCatalog(url);
    return { list: result.list, hasNextPage: false };
  }

  nextData(html) {
    const doc = new Document(html);
    const node = doc.selectFirst("#__NEXT_DATA__");
    if (!node) return null;
    const raw = node.text || node.html || "";
    try {
      return JSON.parse(raw);
    } catch (error) {
      return null;
    }
  }

  async getDetail(url) {
    const html = await this.requestText(url, this.apiHeaders());
    const data = this.nextData(html);
    const props = data && data.props ? data.props.pageProps : null;
    const info = props && props.novelInfo ? props.novelInfo : {};
    let cover = info.novel_image || "";
    if (cover && !cover.startsWith("http")) cover = this.source.baseUrl + cover;
    if (cover.startsWith("//")) cover = "https:" + cover;
    const authors = props && Array.isArray(props.authors) ? props.authors : [];
    const genres = props && Array.isArray(props.genres) ? props.genres.map((g) => g.name).filter(Boolean) : [];
    const chapters = [];
    const novelId = info.novel_id;
    if (novelId) {
      let payload;
      try {
        const api = this.source.baseUrl + "/api/chapters?id=" + novelId + "&index=0&limit=5000";
        payload = JSON.parse(await this.requestText(api, this.apiHeaders()));
      } catch (error) {
        payload = null;
      }
      const rows = payload && Array.isArray(payload.results) ? payload.results : [];
      rows.forEach((row) => {
        let link = this.source.baseUrl + (row.slug || "");
        if (link.startsWith("//")) link = "https:" + link;
        chapters.push({
          name: row.chapter_name || "Chapter",
          url: link,
          scanlator: "",
          dateUpload: this.parseChapterDate(row.updated_at)
        });
      });
    }
    return {
      name: info.novel_name || "",
      link: url,
      imageUrl: cover,
      description: info.novel_description || "",
      author: authors.length ? authors[0].name || "" : "",
      genre: genres,
      status: this.parseStatus(info.novel_status),
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const html = await this.requestText(url, this.apiHeaders());
    const data = this.nextData(html);
    const props = data && data.props ? data.props.pageProps : null;
    const cached = props && props.cachedChapterInfo ? props.cachedChapterInfo : null;
    if (!cached) return "<p>Chapter unavailable.</p>";
    const raw = String(cached.content || "");
    const sections = raw.split(/<p>|<br\s*\/?>/i);
    const parts = sections.map((section) => {
      return String(section).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    }).filter(Boolean);
    const title = "<h2>" + String(cached.chapter_name || "").trim() + "</h2>";
    return title + parts.map((text) => "<p>" + text + "</p>").join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Title", state: [] },
      {
        type_name: "SelectFilter",
        name: "Sort By:",
        state: 0,
        values: [
          { name: "Latest Release", value: "latest" },
          { name: "Hot Novel", value: "hot" },
          { name: "Complete Novel", value: "complete" }
        ]
      }
    ];
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("google_translate_element") && !line.includes("listen-chapter"))
      .join("\n");
  }

  getSourcePreferences() {
    return [];
  }
}
