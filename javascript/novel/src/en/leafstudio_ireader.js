const mangayomiSources = [
{
  "name": "LeafStudio",
  "id": 1744769500,
  "baseUrl": "https://leafstudio.site",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://leafstudio.site/",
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
  "notes": "Ported from IReader. /novels pagination, search query, reversed chapter list, retry logic.",
  "pkgPath": "novel/src/en/leafstudio_ireader.js"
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

  async requestDoc(url, headers) {
    return new Document(await this.requestText(url, headers));
  }

  absolute(href) {
    if (!href) return "";
    if (href.startsWith("http")) return href;
    if (href.startsWith("//")) return "https:" + href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  parseList(doc) {
    const list = [];
    doc.select("a.novel-item").forEach((item) => {
      const href = item.getHref || item.attr("href");
      const nameNode = item.selectFirst("p.novel-item-title");
      if (!href || !nameNode) return;
      const coverNode = item.selectFirst("img.novel-item-Cover");
      const imageUrl = coverNode ? coverNode.attr("src") || "" : "";
      list.push({ name: String(nameNode.text || "").trim(), link: this.absolute(href), imageUrl });
    });
    return { list, hasNextPage: list.length > 0 };
  }

  listUrl(page, query) {
    const p = Number(page) || 1;
    let url = this.source.baseUrl + (p > 1 ? "/novels/page/" + p : "/novels");
    if (query) {
      url += "?search=" + encodeURIComponent(query) + "&type=&language=&status=&sort=";
    }
    return url;
  }

  async getPopular(page) {
    const url = this.listUrl(page, "");
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.listUrl(page, String(query || "").trim());
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1.title");
    const coverNode = doc.selectFirst("img#novel_cover");
    let cover = coverNode ? coverNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const description = doc.select("div.desc_div > p")
      .map((p) => String(p.text || "").trim()).filter(Boolean).join("\n\n");
    const genres = doc.select("div#tags_div > a.novel_genre")
      .map((a) => String(a.text || "").trim()).filter(Boolean);
    const statusNode = doc.selectFirst("a#novel_status");
    const statusText = statusNode ? String(statusNode.text || "").trim() : "";
    const chapters = [];
    doc.select("a.free_chap.chap").forEach((a) => {
      const href = String(a.getHref || a.attr("href") || "").trim();
      if (!href) return;
      chapters.push({
        name: String(a.text || "").trim() || "Chapter",
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    chapters.reverse();
    return {
      name: titleNode ? String(titleNode.text || "").trim() : "",
      link: url,
      imageUrl: cover,
      description,
      author: "",
      genre: genres,
      status: statusText === "Active" ? 0 : 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const paragraphs = doc.select("article > p.chapter_content")
      .map((p) => String(p.text || "").replace(/<[^>]+>/g, "").trim())
      .filter(Boolean);
    return paragraphs.map((text) => "<p>" + text + "</p>").join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Title", state: [] }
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
