const mangayomiSources = [
{
  "name": "LightNovelReader",
  "id": 1722645553,
  "baseUrl": "https://lightnovelreader.org",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://lightnovelreader.org/",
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
  "notes": "Ported from IReader. Ranking/search lists, POST search, retry logic.",
  "pkgPath": "novel/src/en/lightnovelreader_ireader.js"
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

  async requestPost(url, body, headers) {
    return await cfRetry(async () => {
      const response = await this.client.post(url, headers || this.getHeaders(url), body);
      if (!response || response.statusCode !== 200) {
        throw new Error("HTTP " + (response ? response.statusCode : "none") + " for " + url);
      }
      return response.body;
    }, 3, 700);
  }

  async requestJson(url, headers, body) {
    const text = body === undefined
      ? await this.requestText(url, headers)
      : await this.requestPost(url, body, headers);
    return JSON.parse(text);
  }

  nextPage(doc) {
    const links = doc.select("a");
    for (let i = 0; i < links.length; i++) {
      const text = String(links[i].text || "").trim();
      if (/next|›|»/i.test(text)) return true;
    }
    return false;
  }

  parseBrowse(doc) {
    const list = [];
    doc.select(".category-items.ranking-category.cm-list > ul > li").forEach((item) => {
      const nameNode = item.selectFirst(".category-name a") || item.selectFirst("a");
      const linkNode = item.selectFirst("a[href]");
      if (!nameNode || !linkNode) return;
      const img = item.selectFirst(".category-img img") || item.selectFirst("img");
      const imageUrl = img ? img.attr("src") || "" : "";
      list.push({
        name: String(nameNode.text || "").trim(),
        link: this.absolute(linkNode.getHref || linkNode.attr("href")),
        imageUrl
      });
    });
    return { list, hasNextPage: doc.select(".cm-pagination").length > 0 };
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/ranking/top-rated/" + (Number(page) || 1);
    return this.parseBrowse(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const body = "keyword=" + encodeURIComponent(String(query || ""));
    try {
      const text = await this.requestPost(this.source.baseUrl + "/detailed-search-lnr", body, this.getHeaders(this.source.baseUrl));
      const payload = JSON.parse(text);
      const rows = payload && Array.isArray(payload.results) ? payload.results : [];
      const list = rows.map((row) => ({
        name: row.original_title || row.title || "",
        link: this.absolute(row.link || ""),
        imageUrl: row.image || ""
      })).filter((item) => item.name && item.link);
      return { list, hasNextPage: false };
    } catch (error) {
      // Fall back to the HTML result list.
    }
    const doc = await this.requestDoc(this.source.baseUrl + "/detailed-search-lnr", this.getHeaders(this.source.baseUrl));
    const list = [];
    doc.select(".category-items.cm-list li").forEach((item) => {
      const nameNode = item.selectFirst(".category-name");
      const linkNode = item.selectFirst(".category-name > a[href]") || item.selectFirst("a[href]");
      if (!nameNode || !linkNode) return;
      const img = item.selectFirst("img");
      list.push({
        name: String(nameNode.text || "").trim(),
        link: this.absolute(linkNode.getHref || linkNode.attr("href")),
        imageUrl: img ? img.attr("src") || "" : ""
      });
    });
    return { list, hasNextPage: false };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst(".novel-title");
    const coverNode = doc.selectFirst(".novels-detail-left img");
    const descriptionNode = doc.selectFirst("body > section:nth-child(4) > div > div > div.col-12.col-xl-9 > div > div:nth-child(5) > div p");
    const authorNode = doc.selectFirst("body > section:nth-child(4) > div > div > div.col-12.col-xl-9 > div > div:nth-child(2) > div > div.novels-detail-right > ul > li:nth-child(6) > div.novels-detail-right-in-right > a");
    const statusNode = doc.selectFirst("body > section:nth-child(4) > div > div > div.col-12.col-xl-9 > div > div:nth-child(2) > div > div.novels-detail-right > ul > li:nth-child(2) > div.novels-detail-right-in-right");
    const genres = doc.select("body > section:nth-child(4) > div > div > div.col-12.col-xl-9 > div > div:nth-child(2) > div > div.novels-detail-right > ul > li:nth-child(3) > div.novels-detail-right-in-right > a")
      .map((a) => String(a.text || "").trim()).filter(Boolean);
    const statusText = statusNode ? statusNode.text : "";
    const status = /completed/i.test(statusText) ? 1 : 0;
    const chapters = [];
    doc.select(".cm-tabs-content > ul > li").forEach((item) => {
      const a = item.selectFirst("a[href]");
      if (!a) return;
      chapters.push({
        name: String(a.text || "").trim(),
        url: this.absolute(a.getHref || a.attr("href")),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: titleNode ? String(titleNode.text || "").trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("src") : "",
      description: descriptionNode ? String(descriptionNode.text || "").trim() : "",
      author: authorNode ? String(authorNode.text || "").trim() : "",
      genre: genres,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("body > section:nth-child(4) > div > div > div.col-12.col-xl-9 > div > div:nth-child(1) > div > div.section-header-title.me-auto > span");
    const parts = doc.select("#chapterText p")
      .map((p) => String(p.text || "").trim()).filter(Boolean);
    const title = titleNode ? "<h2>" + String(titleNode.text || "").trim() + "</h2>" : "";
    return title + parts.map((text) => "<p>" + text + "</p>").join("\n");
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
