const mangayomiSources = [
  {
    "name": "WebNovel (IReader port)",
    "id": 1566641232,
    "baseUrl": "https://www.webnovel.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://www.webnovel.com/",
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
    "notes": "Ported from IReader. Volume grouping, locked-chapter markers and retry.",
    "pkgPath": "novel/src/en/webnovel_ireader.js"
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
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36"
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
    if (href.startsWith("//")) return "https:" + href;
    if (href.startsWith("http")) return href;
    return this.source.baseUrl + (href.startsWith("/") ? href : "/" + href);
  }

  parseNovelList(doc) {
    const list = [];
    const selector = doc.select(".j_list_container li").length
      ? ".j_list_container li"
      : ".j_category_wrapper li";
    doc.select(selector).forEach((item) => {
      const thumb = item.selectFirst(".g_thumb[href]");
      if (!thumb) return;
      const img = thumb.selectFirst("img[data-original]") || thumb.selectFirst("img[src]");
      let imageUrl = img ? img.attr("data-original") || img.attr("src") : "";
      if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
      list.push({
        name: thumb.attr("title") || (img ? img.attr("alt") : ""),
        link: this.absolute(thumb.getHref),
        imageUrl
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/stories/novel?gender=1&bookStatus=0&orderBy=1&pageIndex=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseNovelList(doc);
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst(".j_page_next") };
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl + "/stories/novel?gender=1&bookStatus=0&orderBy=5&pageIndex=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseNovelList(doc);
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst(".j_page_next") };
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/search?keywords=" + encodeURIComponent(query.replace(/ /g, "+")) + "&pageIndex=" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseNovelList(doc);
    return { list, hasNextPage: list.length >= 20 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const imageNode = doc.selectFirst(".g_thumb > img[alt]") || doc.selectFirst(".g_thumb > img");
    const name = imageNode ? imageNode.attr("alt") : "";
    let cover = imageNode ? imageNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const description = doc.selectFirst(".j_synopsis > p").text;
    const authorNode = doc.select(".det-info .c_s").filter((node) => node.text === "Author:")[0];
    const author = authorNode && authorNode.nextElementSibling ? authorNode.nextElementSibling.text : "";
    const genre = doc.select(".det-hd-detail > .det-hd-tag[title]").map((node) => node.attr("title"));
    const statusNode = doc.selectFirst('.det-hd-detail svg[title="Status"]');
    const status = /complete/i.test(statusNode ? statusNode.attr("title") : "") ? 1 : 0;

    const chapters = [];
    const catalogUrl = url.replace(/\/$/, "") + "/catalog";
    const catalog = await this.requestDoc(catalogUrl, this.getHeaders(catalogUrl));
    catalog.select(".volume-item").forEach((volume) => {
      volume.select("li a[title][href]").forEach((link) => {
        const locked = !!link.selectFirst("svg");
        chapters.push({
          name: (locked ? "🔒 " : "") + link.attr("title"),
          url: this.absolute(link.getHref),
          scanlator: "",
          dateUpload: "0"
        });
      });
    });

    return { name, link: url, imageUrl: cover, description, author, genre, status, chapters };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const title = doc.selectFirst(".cha-tit");
    const words = doc.selectFirst(".cha-words");
    if (!words) throw new Error("Chapter content not found: " + url);
    return (title ? title.outerHtml : "") + words.outerHtml;
  }

  cleanHtmlContent(html) {
    const doc = new Document(String(html));
    const commentNodes = doc.select(".para-comment");
    for (const node of commentNodes) {
      if (node.remove) node.remove();
    }
    return doc.outerHtml;
  }

  getFilterList() {
    return [
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { name: "Popular", value: "1" },
          { name: "Recommended", value: "2" },
          { name: "Most Collections", value: "3" },
          { name: "Rating", value: "4" },
          { name: "Time Updated", value: "5" }
        ]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
