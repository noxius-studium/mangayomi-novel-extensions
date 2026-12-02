const mangayomiSources = [
  {
    "name": "Wuxiaworld",
    "id": 929509864,
    "baseUrl": "https://www.wuxiaworld.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.wuxiaworld.com/",
    "dateFormat": "",
    "dateFormatLocale": "",
    "isNsfw": false,
    "hasCloudflare": false,
    "sourceCodeUrl": "",
    "apiUrl": "https://www.wuxiaworld.com/api",
    "version": "1.0.0",
    "isManga": false,
    "itemType": 2,
    "isFullData": false,
    "appMinVerReq": "0.5.0",
    "additionalParams": "",
    "sourceCodeLanguage": 1,
    "notes": "Ported from IReader wuxiaworld: batch entry targets Item.kt (DTO), behaviour taken from companion Wuxiaworld.kt (JSON novel API, MUI selectors, AJAX chapters).",
    "pkgPath": "novel/src/en/wuxiaworld_ireader.js"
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

  async requestPost(url, headers, body) {
    return await cfRetry(async () => {
      const response = await this.client.post(url, headers, body);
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

  stripHtml(value) {
    if (!value) return "";
    try {
      return new Document(String(value)).text.trim();
    } catch (error) {
      return String(value).replace(/<[^>]+>/g, " ").trim();
    }
  }

  parseBooks(json) {
    const items = json && Array.isArray(json.items) ? json.items : [];
    return {
      list: items.map((book) => ({
        name: book.name || "",
        link: this.source.baseUrl + "/novel/" + (book.slug || ""),
        imageUrl: book.coverUrl || "",
        author: book.authorName || "",
        description: this.stripHtml(book.synopsis),
        genre: Array.isArray(book.genres) ? book.genres : [],
        status: /complete/i.test(book.description || "") ? 1 : 0
      })),
      hasNextPage: false
    };
  }

  async getPopular(page) {
    return this.parseBooks(await this.requestJson(this.source.apiUrl + "/novels"));
  }

  async getLatestUpdates(page) {
    return this.parseBooks(await this.requestJson(this.source.apiUrl + "/novels"));
  }

  async search(query, page, filters) {
    const url = this.source.apiUrl + "/novels/search?query=" + encodeURIComponent(String(query || ""));
    return this.parseBooks(await this.requestJson(url));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst("h1.MuiTypography-root");
    const name = nameNode ? nameNode.text.trim() : "";
    const coverNode = doc.selectFirst(".MuiGrid-container .MuiGrid-root img");
    const cover = coverNode ? this.absolute(coverNode.attr("src") || "") : "";
    const descriptionNode = doc.selectFirst(".fr-view.prose p:nth-child(1)");
    const description = descriptionNode ? descriptionNode.text.trim() : "";
    const authorNode = doc.selectFirst("div.mx-auto.text-center.my-0:nth-child(2)");
    const author = authorNode ? authorNode.text.trim() : "";
    const genre = doc.select(".flex-wrap.justify-center a").map((node) => node.text.trim()).filter(Boolean);
    const statusNode = doc.selectFirst("#full-width-tabpanel-0  div  p:nth-child(2)");
    const status = /complete/i.test(statusNode ? statusNode.text : "") ? 1 : 0;

    const chapterHtml = await this.requestPost(url.replace(/\/$/, "") + "/ajax/chapters/", this.getHeaders(url), {});
    const chapterDoc = new Document(chapterHtml);
    const chapters = [];
    chapterDoc
      .select("div.MuiCollapse-root.MuiCollapse-vertical.MuiCollapse-entered.ww-c4sutr > div > div > div > div > div > div > a")
      .forEach((element) => {
        const href = element.getHref || element.attr("href") || "";
        if (!href) return;
        const nameNode = element.selectFirst("span span");
        chapters.push({
          name: nameNode ? nameNode.text.trim() : element.text.trim(),
          url: this.absolute(href),
          scanlator: "",
          dateUpload: "0"
        });
      });
    chapters.reverse();

    return { name, link: url, imageUrl: cover, description, author, genre, status, chapters };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h4.MuiTypography-root.MuiTypography-h4 > span:nth-child(1)");
    const title = titleNode ? "<h3>" + titleNode.text.trim() + "</h3>\n" : "";
    const paragraphs = doc.select(".max-w-none p").map((node) => node.outerHtml);
    return title + paragraphs.join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("google_translate_element") && !line.includes("listen-chapter"))
      .join("\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
