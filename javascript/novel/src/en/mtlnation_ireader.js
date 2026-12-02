const mangayomiSources = [
{
  "name": "ChapterDTO",
  "id": 3601885530,
  "baseUrl": "https://reader-hub.com",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://reader-hub.com/",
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
  "notes": "Ported from IReader. Library explore/search, detail and chapter selectors, retry logic.",
  "pkgPath": "novel/src/en/mtlnation_ireader.js"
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

  listingUrl(kind, query, page) {
    const p = Number(page) || 1;
    const q = String(query || "").trim().replace(/\s+/g, "+");
    return this.source.baseUrl + "/library?query=" + q + "&sort="
      + (kind === "search" ? "chapter_new" : "novel_new") + "&page=" + p;
  }

  parseList(doc) {
    const list = [];
    doc.select(".row .my-shadow").forEach((item) => {
      const link = item.selectFirst(".content a[href]");
      const nameNode = item.selectFirst(".content h3");
      if (!link || !nameNode) return;
      const img = item.selectFirst(".content a img");
      const imageUrl = img ? img.attr("src") || "" : "";
      list.push({
        name: String(nameNode.text || "").trim(),
        link: this.absolute(link.getHref || link.attr("href")),
        imageUrl
      });
    });
    return { list, hasNextPage: doc.select(".block").length > 0 };
  }

  async getPopular(page) {
    const url = this.listingUrl("latest", "", page);
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.listingUrl("search", query, page);
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1.q-mt-xs");
    const coverNode = doc.selectFirst(".text-center img");
    const authorNode = doc.selectFirst("div:nth-child(1) > div.text-subtitle1.text-bold.text-grey-8");
    const genres = doc.select(".q-my-xs a").map((a) => String(a.text || "").trim()).filter(Boolean);
    const descriptionParts = doc.select(".text-synopsis p")
      .map((p) => String(p.text || "").trim()).filter(Boolean);
    const statusNode = doc.selectFirst(".row.q-mx-auto.q-my-md.justify-center.text-left > div:nth-child(3) > div.text-subtitle1.text-bold.text-grey-8");
    const statusText = statusNode ? statusNode.text : "";
    const chapters = [];
    doc.select(".chapters a").forEach((a) => {
      const href = a.getHref || a.attr("href");
      if (!href) return;
      const nameNode = a.selectFirst(".text-bold") || a;
      chapters.push({
        name: String(nameNode.text || "").trim() || "Chapter",
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: titleNode ? String(titleNode.text || "").trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("src") : "",
      description: descriptionParts.join("\n"),
      author: authorNode ? String(authorNode.text || "").trim() : "",
      genre: genres,
      status: /completed/i.test(statusText) ? 1 : 0,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("#item-0 > div:nth-child(2)");
    const title = titleNode ? String(titleNode.text || "").replace(/\r/g, "").trim() : "";
    const parts = doc.select(".font-poppins p")
      .map((p) => String(p.text || "").trim()).filter(Boolean);
    return (title ? "<h2>" + title + "</h2>" : "")
      + parts.map((text) => "<p>" + text + "</p>").join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Title", state: [] },
      {
        type_name: "SelectFilter",
        name: "Sort By:",
        state: 0,
        values: [{ name: "Latest", value: "novel_new" }]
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
