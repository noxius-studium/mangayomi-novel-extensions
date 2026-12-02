const mangayomiSources = [
  {
    "name": "WebNovelSite",
    "id": 1921628087,
    "baseUrl": "https://webnovel.site",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://webnovel.site/",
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
    "notes": "Ported from IReader WebNovelSite.kt: Madara-style browse/search cards, reversed AJAX chapter list and reading-content cleanup.",
    "pkgPath": "novel/src/en/webnovelsite_ireader.js"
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

  listingUrl(mode, page, query) {
    const base = this.source.baseUrl;
    if (mode === "search") {
      return base + "/page/" + page + "/?s=" + encodeURIComponent(query) + "&post_type=wp-manga";
    }
    const orderBy = {
      trending: "trending",
      new: "new-manga",
      views: "views",
      rating: "rating"
    }[mode];
    const suffix = orderBy ? "?m_orderby=" + orderBy : "";
    return base + "/novel-list/page/" + page + "/" + suffix;
  }

  async fetchList(url, selector) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select(selector).forEach((card) => {
      const linkNode = card.selectFirst("a");
      if (!linkNode) return;
      const href = linkNode.getHref || linkNode.attr("href") || "";
      if (!href) return;
      const name = linkNode.attr("title") || linkNode.text.trim();
      const imageNode = linkNode.selectFirst("img");
      const image = imageNode ? (imageNode.attr("src") || "") : "";
      list.push({ name, link: this.absolute(href), imageUrl: this.absolute(image) });
    });
    const next = doc.selectFirst(".nav-previous");
    return { list, hasNextPage: !!next && /older posts/i.test(next.text || "") };
  }

  async getPopular(page) {
    return await this.fetchList(this.listingUrl("latest", page, ""), ".page-content-listing .c-image-hover a");
  }

  async getLatestUpdates(page) {
    return await this.fetchList(this.listingUrl("new", page, ""), ".page-content-listing .c-image-hover a");
  }

  async search(query, page, filters) {
    return await this.fetchList(this.listingUrl("search", page, query), ".c-tabs-item__content");
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nameNode = doc.selectFirst(".post-title h1");
    const name = nameNode ? nameNode.text.trim() : "";
    const coverNode = doc.selectFirst(".summary_image a img");
    const cover = coverNode ? this.absolute(coverNode.attr("src") || "") : "";
    const description = doc.select(".description-summary p").map((node) => node.text.trim()).join("\n\n");

    const statusNode = doc.selectFirst(".post-status .summary-content");
    const statusText = statusNode ? statusNode.text : "";
    const status = /completed/i.test(statusText) ? 1 : /ongoing|on-going/i.test(statusText) ? 0 : 5;

    const chapterDoc = await this.requestDocFromPost(url.replace(/\/$/, "") + "/ajax/chapters/", url);
    const chapters = [];
    chapterDoc.select("li.wp-manga-chapter a").forEach((element) => {
      const href = element.getHref || element.attr("href") || "";
      if (!href) return;
      chapters.push({
        name: element.text.trim() || element.attr("title") || "Chapter",
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    chapters.reverse();

    return { name, link: url, imageUrl: cover, description, author: "", genre: [], status, chapters };
  }

  async requestDocFromPost(url, referer) {
    const headers = Object.assign({}, this.getHeaders(referer), { Referer: referer });
    const html = await this.requestPost(url, headers, {});
    return new Document(html);
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const nodes = doc.select("div.reading-content h3, div.reading-content p");
    return nodes.map((node) => node.outerHtml).join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .split("\n")
      .filter((line) => !line.includes("google_translate_element") && !line.includes("listen-chapter"))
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
          { name: "New", value: "new" },
          { name: "Most Views", value: "views" },
          { name: "Rating", value: "rating" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
