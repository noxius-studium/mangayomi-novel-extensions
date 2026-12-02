const mangayomiSources = [
  {
    "name": "Novel Fire (IReader port)",
    "id": 2445599938,
    "baseUrl": "https://novelfire.net",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelfire.net/",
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
    "notes": "Ported from IReader. Paginated chapters with rate-limit detection and retry.",
    "pkgPath": "novel/src/en/novelfire_ireader.js"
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

  parseList(doc, itemSelector, nameSelector, coverSelector, coverAtt) {
    const list = [];
    doc.select(itemSelector).forEach((item) => {
      const nameNode = item.selectFirst(nameSelector);
      const linkNode = item.selectFirst("a[href]") || item.selectFirst(nameSelector + " a[href]");
      if (!nameNode || !linkNode) return;
      const coverNode = coverSelector ? item.selectFirst(coverSelector) : null;
      let imageUrl = coverNode ? coverNode.attr(coverAtt || "src") : "";
      if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
      list.push({
        name: nameNode.text,
        link: this.absolute(linkNode.getHref),
        imageUrl
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/search-adv?sort=rank-top&page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return { list: this.parseList(doc, ".novel-item", "h4.novel-title", ".novel-cover img", "data-src"), hasNextPage: page < 100 };
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl + "/search-adv?sort=date&page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return { list: this.parseList(doc, ".novel-item", "h4.novel-title", ".novel-cover img", "data-src"), hasNextPage: page < 100 };
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/search?keyword=" + encodeURIComponent(query) + "&page=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select(".novel-list.chapters .novel-item").forEach((item) => {
      const linkNode = item.selectFirst("a[title][href]");
      if (!linkNode) return;
      const coverNode = item.selectFirst(".novel-cover > img");
      let imageUrl = coverNode ? coverNode.attr("src") : "";
      if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
      list.push({ name: linkNode.attr("title") || linkNode.text, link: this.absolute(linkNode.getHref), imageUrl });
    });
    return { list, hasNextPage: list.length > 0 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const name = doc.selectFirst(".novel-title").text;
    const coverNode = doc.selectFirst(".cover > img");
    let cover = coverNode ? coverNode.attr("data-src") || coverNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const description = doc.selectFirst(".summary .content").text;
    const author = doc.selectFirst(".author .property-item > span").text;
    const genre = doc.select(".categories .property-item").map((item) => item.text);
    const statusNode = doc.selectFirst(".property-item:contains(Status)");
    const statusText = statusNode ? statusNode.text : "";
    const status = /completed/i.test(statusText) ? 1 : /ongoing/i.test(statusText) ? 0 : 5;

    // IReader paginates chapters 100 at a time; continue past a failed page.
    const header = doc.selectFirst(".header-stats .icon-book-open");
    const headerText = header ? (header.parent ? header.parent.text : header.text) : "";
    const countMatch = String(headerText).match(/(\d[\d,]*)/);
    const total = countMatch ? parseInt(countMatch[1].replace(/,/g, ""), 10) : 0;
    const pageCount = Math.max(1, Math.ceil(total / 100));

    const chapters = [];
    for (let chapterPage = 1; chapterPage <= pageCount; chapterPage++) {
      let pageDoc;
      try {
        const chapterUrl = url.replace(/\/$/, "") + "/chapters?page=" + chapterPage;
        pageDoc = await this.requestDoc(chapterUrl, this.getHeaders(chapterUrl));
      } catch (error) {
        continue;
      }
      pageDoc.select(".chapter-list li").forEach((item) => {
        const linkNode = item.selectFirst("a[title][href]");
        if (!linkNode) return;
        chapters.push({
          name: linkNode.attr("title") || linkNode.text,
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
    const body = doc.selectFirst("#content");
    if (!body) throw new Error("Content not found: " + url);
    return body.outerHtml;
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    const paragraphs = doc.select("p").map((node) => node.text).filter((text) => text && text.length > 0);
    return paragraphs.join("\n\n");
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [{ name: "Popular", value: "rank-top" }, { name: "Latest", value: "date" }]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
