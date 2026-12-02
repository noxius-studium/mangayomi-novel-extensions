const mangayomiSources = [
  {
    "name": "LightNovelPub (IReader port)",
    "id": 1123284559,
    "baseUrl": "https://www.lightnovelpub.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.lightnovelpub.com/",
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
    "notes": "Ported from IReader. JSON live search plus paginated chapters with retry.",
    "pkgPath": "novel/src/en/lightnovelpub_ireader.js"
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
      "X-Requested-With": "XMLHttpRequest",
      "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors"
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

  parseBrowse(doc) {
    const list = [];
    doc.select(".novel-item").forEach((item) => {
      const linkNode = item.selectFirst(".novel-title > a[href]") || item.selectFirst("a[href]");
      const nameNode = item.selectFirst(".novel-title");
      if (!linkNode || !nameNode) return;
      const coverNode = item.selectFirst("img[data-src]") || item.selectFirst("img[src]");
      let imageUrl = coverNode ? coverNode.attr("data-src") || coverNode.attr("src") : "";
      if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
      list.push({ name: nameNode.text, link: this.absolute(linkNode.getHref), imageUrl });
    });
    const next = doc.selectFirst(".pagination li");
    return { list, hasNextPage: list.length > 0 && !!next };
  }

  async browse(order, page) {
    const url = this.source.baseUrl + "/browse/all/" + order + "/all/" + page;
    return this.parseBrowse(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getPopular(page) {
    return await this.browse("popular", page);
  }

  async getLatestUpdates(page) {
    return await this.browse("updated", page);
  }

  async search(query, page) {
    // IReader uses the live-search JSON endpoint for free-text queries.
    try {
      const apiUrl = "https://www.lightnovelpub.com/lnsearchlive";
      const body = await cfRetry(async () => {
        const response = await this.client.post(
          apiUrl,
          this.getHeaders(apiUrl),
          "inputContent=" + encodeURIComponent(query)
        );
        if (!response || response.statusCode !== 200) {
          throw new Error("Live search HTTP " + (response ? response.statusCode : "none"));
        }
        return response.body;
      }, 2, 700);
      const payload = JSON.parse(body);
      if (payload && payload.resultview) {
        return this.parseBrowse(new Document(payload.resultview));
      }
    } catch (error) {
      // Fall through to HTML search on a broken live endpoint.
    }
    const url = this.source.baseUrl + "/search?keyword=" + encodeURIComponent(query) + "&page=" + page;
    return this.parseBrowse(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = doc.selectFirst("h1.novel-title").text;
    const coverNode = doc.selectFirst("figure.cover img[data-src]") || doc.selectFirst("figure.cover img");
    let cover = coverNode ? coverNode.attr("data-src") || coverNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const description = doc.selectFirst(".summary > .content").text;
    const author = doc.selectFirst(".author > a > span").text;
    const genre = doc.select("div.categories > ul > li").map((item) => item.text);
    const statusNode = doc.selectFirst("div.header-stats > span");
    const status = /complete/i.test(statusNode ? statusNode.text : "") ? 1 : 0;

    let lastPage = 1;
    try {
      const stats = doc.selectFirst("#novel .header-stats > span:nth-child(1) > strong");
      const count = parseInt(String(stats ? stats.text : "0").replace(/,/g, ""), 10);
      if (count > 0) lastPage = Math.ceil(count / 100);
    } catch (error) {
      lastPage = 1;
    }

    const chapters = [];
    for (let chapterPage = 1; chapterPage <= lastPage; chapterPage++) {
      let pageDoc;
      try {
        const chapterUrl = url.replace(/\/$/, "") + "/chapters/page-" + chapterPage;
        pageDoc = await this.requestDoc(chapterUrl, this.getHeaders(chapterUrl));
      } catch (error) {
        continue;
      }
      pageDoc.select(".chapter-list li").forEach((item) => {
        const linkNode = item.selectFirst("a[href]");
        const nameNode = item.selectFirst(".chapter-title");
        if (!linkNode || !nameNode) return;
        chapters.push({
          name: nameNode.text,
          url: this.absolute(linkNode.getHref),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }

    return { name, link: url, imageUrl: cover, description, author, genre, status, chapters };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return doc.selectFirst("#chapter-container").outerHtml;
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("lightnovelpub") && !line.includes("no_vel_read_ing"))
      .join("\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Order",
        state: 0,
        values: [{ name: "Popular", value: "popular" }, { name: "New", value: "new" }, { name: "Updates", value: "updated" }]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
