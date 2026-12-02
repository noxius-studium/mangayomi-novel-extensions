const mangayomiSources = [
  {
    "name": "WuxiaClick",
    "id": 881388478,
    "baseUrl": "https://wuxia.click",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://wuxia.click/",
    "dateFormat": "",
    "dateFormatLocale": "",
    "isNsfw": false,
    "hasCloudflare": false,
    "sourceCodeUrl": "",
    "apiUrl": "https://wuxiaworld.eu/api",
    "version": "1.0.0",
    "isManga": false,
    "itemType": 2,
    "isFullData": false,
    "appMinVerReq": "0.5.0",
    "additionalParams": "",
    "sourceCodeLanguage": 1,
    "notes": "Ported from IReader WuxiaClick.kt: wuxiaworld.eu JSON novels/chapters API, offset pagination and #chapterText HTML content.",
    "pkgPath": "novel/src/en/wuxiaclick_ireader.js"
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
      Referer: this.source.baseUrl,
      Origin: this.source.baseUrl,
      Accept: "application/json, text/html",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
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

  async requestJson(url) {
    return JSON.parse(await this.requestText(url, this.getHeaders(url)));
  }

  ordering(index) {
    if (index === 1) return "-views";
    if (index === 2) return "-rating";
    return "-id";
  }

  parseBookList(json) {
    const results = json && Array.isArray(json.results) ? json.results : [];
    return {
      list: results.map((item) => ({
        name: item.name || "",
        link: this.source.baseUrl + "/novel/" + (item.slug || ""),
        imageUrl: item.image || "",
        description: item.description || ""
      })),
      hasNextPage: !!json.next
    };
  }

  async getPopular(page) {
    const offset = (page - 1) * 20;
    const url = this.source.apiUrl + "/novels?ordering=-id&limit=20&offset=" + offset;
    return this.parseBookList(await this.requestJson(url));
  }

  async getLatestUpdates(page) {
    const offset = (page - 1) * 20;
    const url = this.source.apiUrl + "/novels?ordering=-id&limit=20&offset=" + offset;
    return this.parseBookList(await this.requestJson(url));
  }

  async search(query, page, filters) {
    const offset = (page - 1) * 20;
    const q = encodeURIComponent(String(query || ""));
    const url = q
      ? this.source.apiUrl + "/novels?search=" + q + "&limit=20&offset=" + offset
      : this.source.apiUrl + "/novels?ordering=-id&limit=20&offset=" + offset;
    return this.parseBookList(await this.requestJson(url));
  }

  async getDetail(url) {
    const parts = String(url).split("/novel/");
    const slug = parts.length > 1 ? parts[1].replace(/\/$/, "") : "";
    let name = "", cover = "", description = "", author = "", genre = [];
    try {
      const json = await this.requestJson(this.source.apiUrl + "/novels/" + slug);
      name = json.name || "";
      cover = json.image || "";
      description = json.description || "";
      author = json.author && json.author.name ? json.author.name : "";
      genre = Array.isArray(json.categories)
        ? json.categories.map((category) => category.name).filter(Boolean)
        : [];
    } catch (error) {
      name = "";
    }

    const chapters = [];
    try {
      const data = await this.requestJson(this.source.apiUrl + "/chapters/" + slug);
      if (Array.isArray(data)) {
        data.forEach((item, index) => {
          chapters.push({
            name: item.title || "Chapter " + (index + 1),
            url: this.source.baseUrl + "/chapter/" + (item.novSlugChapSlug || ""),
            scanlator: "",
            dateUpload: "0"
          });
        });
      }
    } catch (error) {
      // Empty chapter list when the API fails, mirroring IReader's fallback.
    }

    return { name, link: url, imageUrl: cover, description, author, genre, status: 5, chapters };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, Object.assign({}, this.getHeaders(url), {
      Referer: this.source.baseUrl,
      Accept: "text/html"
    }));
    let nodes = doc.select("#chapterText, [id=chapterText]").map((node) => node.text.trim()).filter((text) => text.length > 2);
    if (!nodes.length) {
      nodes = doc.select("p")
        .map((node) => node.text.trim())
        .filter((text) => text.length > 10 && !/wuxiaclick/i.test(text));
    }
    if (!nodes.length) nodes = ["Content not available"];
    return nodes.map((text) => "<p>" + text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !/WuxiaClick/i.test(line))
      .join("\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { name: "Latest", value: "latest" },
          { name: "Popular", value: "popular" },
          { name: "Rating", value: "rating" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
