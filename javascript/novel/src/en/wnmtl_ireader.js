const mangayomiSources = [
  {
    "name": "WnMtl",
    "id": 2469068102,
    "baseUrl": "https://www.wnmtl.org",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.wnmtl.org/",
    "dateFormat": "",
    "dateFormatLocale": "",
    "isNsfw": false,
    "hasCloudflare": false,
    "sourceCodeUrl": "",
    "apiUrl": "https://api.mystorywave.com/story-wave-backend/api/v1/content",
    "version": "1.0.0",
    "isManga": false,
    "itemType": 2,
    "isFullData": false,
    "appMinVerReq": "0.5.0",
    "additionalParams": "",
    "sourceCodeLanguage": 1,
    "notes": "Ported from IReader WnMtl.kt: mystorywave JSON books/search/chapters endpoints, site-domain header and 100-per-page chapter pagination.",
    "pkgPath": "novel/src/en/wnmtl_ireader.js"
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
      "site-domain": "www.wnmtl.org",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/104.0.0.0 Safari/537.36"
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
    const text = await this.requestText(url, this.getHeaders(url));
    return JSON.parse(text);
  }

  bookKey(item) {
    const slug = String(item.title || "").replace(/ /g, "-");
    return this.source.baseUrl + "/book/" + item.id + "-" + slug;
  }

  bookListFromJson(json) {
    const items = json && json.data && Array.isArray(json.data.list) ? json.data.list : [];
    return {
      list: items.map((item) => ({
        name: item.title || "",
        link: this.bookKey(item),
        imageUrl: item.coverImgUrl || "",
        author: item.authorPseudonym || "",
        description: item.synopsis || "",
        genre: item.genreName ? [item.genreName] : [],
        status: item.status === 0 ? 0 : 1
      })),
      hasNextPage: items.length > 0
    };
  }

  async getPopular(page) {
    const url = this.source.apiUrl + "/books?pageNumber=" + page + "&pageSize=20";
    return this.bookListFromJson(await this.requestJson(url));
  }

  async getLatestUpdates(page) {
    const url = this.source.apiUrl + "/books?pageNumber=" + page + "&pageSize=20";
    return this.bookListFromJson(await this.requestJson(url));
  }

  async search(query, page, filters) {
    const keyword = encodeURIComponent(String(query || "").replace(/ /g, "+"));
    const url = this.source.apiUrl + "/books/search?keyWord=" + keyword + "&pageNumber=" + page + "&pageSize=50";
    return this.bookListFromJson(await this.requestJson(url));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst(".book-name span");
    const name = nameNode ? nameNode.text.trim() : "";
    const coverNode = doc.selectFirst(".cover-container .cover img");
    const cover = coverNode ? this.absolute(coverNode.attr("src") || "") : "";
    const authorNode = doc.selectFirst(".author-name");
    const author = authorNode ? authorNode.text.trim() : "";
    const genre = doc.select(".gnere-name").map((node) => node.text.trim()).filter(Boolean);
    const descriptionNode = doc.selectFirst("#about-panel .content");
    const description = descriptionNode ? descriptionNode.text.trim() : "";

    const parts = String(url).split("/book/");
    const bookId = parts.length > 1 ? parts[1].split("-")[0] : "";
    const chapters = [];
    let page = 1;
    let maxPage = 2;
    while (page < maxPage) {
      const chapterUrl = this.source.apiUrl + "/chapters/page?sortDirection=ASC&bookId=" + bookId +
        "&pageNumber=" + page + "&pageSize=100";
      const json = await this.requestJson(chapterUrl);
      const data = json && json.data ? json.data : {};
      maxPage = data.totalPages || 1;
      const items = Array.isArray(data.list) ? data.list : [];
      items.forEach((item) => {
        const slug = String(item.title || "").replace(/ /g, "-");
        chapters.push({
          name: item.title || "Chapter",
          url: this.source.baseUrl + "/chapter/" + item.id + "-" + slug,
          scanlator: "",
          dateUpload: String(item.updateTime || "0")
        });
      });
      page++;
      if (page < maxPage) await cfDelay(200);
    }

    return { name, link: url, imageUrl: cover, description, author, genre, status: 5, chapters };
  }

  async getHtmlContent(name, url) {
    const parts = String(url).split("/chapter/");
    const chapterId = parts.length > 1 ? parts[1].split("-")[0] : "";
    const json = await this.requestJson(this.source.apiUrl + "/chapters/" + chapterId);
    const data = json && json.data ? json.data : {};
    const paragraphs = String(data.content || "")
      .split(/\\n\\n|\n\n/)
      .map((text) => text.trim())
      .filter(Boolean);
    const title = data.title || name || "";
    return (title ? "<h3>" + title + "</h3>\n" : "") +
      paragraphs.map((text) => "<p>" + text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("google_translate_element"))
      .join("\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
