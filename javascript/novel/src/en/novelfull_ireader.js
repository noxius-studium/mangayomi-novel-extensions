const mangayomiSources = [
  {
    "name": "NovelFull (IReader port)",
    "id": 1881182947,
    "baseUrl": "https://novelfull.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelfull.com/",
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
    "notes": "Ported from IReader. Bounded-concurrency chapter pagination with retry.",
    "pkgPath": "novel/src/en/novelfull_ireader.js"
  }
];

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
      "Cache-Control": "max-age=0",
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
    doc.select("div.archive div.row").forEach((item) => {
      const linkNode = item.selectFirst("h3.truyen-title a[href]");
      if (!linkNode) return;
      const coverNode = item.selectFirst(".col-xs-3 img[src]");
      list.push({
        name: linkNode.attr("title") || linkNode.text,
        link: this.absolute(linkNode.getHref),
        imageUrl: coverNode ? this.absolute(coverNode.attr("src")) : ""
      });
    });
    return list;
  }

  async listing(path, page) {
    const url = this.source.baseUrl + path + "?page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst("ul > li.last > a") };
  }

  async getPopular(page) {
    return await this.listing("/most-popular", page);
  }

  async getLatestUpdates(page) {
    return await this.listing("/latest-release-novel", page);
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/search?keyword=" + encodeURIComponent(query) + "&page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst("ul > li.last > a") };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = doc.selectFirst(".info-holder h3.title").text;
    const coverNode = doc.selectFirst(".book img[src]");
    const cover = coverNode ? this.absolute(coverNode.attr("src")) : "";
    const description = doc.select(".desc-text p").map((node) => node.text).join("\n");
    const author = doc.selectFirst(".info a").text;
    const genre = doc.select("div.info > div:nth-child(3) a").map((node) => node.text);
    const statusNode = doc.selectFirst("div.info > div:nth-child(5) a");
    const status = /complete/i.test(statusNode ? statusNode.text : "") ? 1 : 0;

    const lastNode = doc.selectFirst("li.last > a[data-page]");
    const maxPage = lastNode ? parseInt(lastNode.attr("data-page"), 10) : 1;
    const chapters = [];

    // IReader fans out over every page; cap concurrency to avoid hammering the site.
    const concurrency = 3;
    for (let start = 1; start <= maxPage; start += concurrency) {
      const batch = [];
      for (let page = start; page < start + concurrency && page <= maxPage; page++) {
        batch.push(
          cfRetry(async () => {
            const pageUrl = url.replace(/\/$/, "") + "?page=" + page;
            const pageDoc = await this.requestDoc(pageUrl, this.getHeaders(pageUrl));
            const rows = [];
            pageDoc.select("ul.list-chapter li").forEach((item) => {
              const linkNode = item.selectFirst("a[href]");
              if (!linkNode) return;
              rows.push({
                name: linkNode.attr("title") || linkNode.text,
                url: this.absolute(linkNode.getHref),
                scanlator: "",
                dateUpload: "0"
              });
            });
            return rows;
          }, 2, 600).catch(() => [])
        );
      }
      const results = await Promise.all(batch);
      for (const rows of results) chapters.push(...rows);
    }

    return { name, link: url, imageUrl: cover, description, author, genre, status, chapters };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return doc.selectFirst("div.txt").outerHtml;
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    return doc.select("h4,p").map((node) => node.text).filter((text) => text && text.length > 0).join("\n\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [{ name: "Latest", value: "latest-release-novel" }, { name: "Popular", value: "most-popular" }]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
