const mangayomiSources = [
  {
    "name": "NovelOnline",
    "id": 4181746087,
    "baseUrl": "https://novelsonline.net",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelsonline.net/",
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
    "notes": "Behavioral port from IReader. top-novel listings with 100 page cap.",
    "pkgPath": "novel/src/en/novelonline_ireader.js"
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

  async requestResponse(url, headers) {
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
      return response;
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

  statusFromText(text) {
    const value = String(text || "");
    if (/complete|completed|finished/i.test(value)) return 1;
    if (/ongoing|releasing|active|in progress/i.test(value)) return 0;
    return 5;
  }

  dateMs(value) {
    const ms = new Date(value).valueOf();
    return String(isNaN(ms) ? 0 : ms);
  }

  parseList(doc) {
    const list = [];
    doc.select(".top-novel-block").forEach((item) => {
      const titleNode = item.selectFirst("h2");
      const linkNode = item.selectFirst("h2 a[href]");
      if (!titleNode || !linkNode) return;
      const imgNode = item.selectFirst(".top-novel-cover img");
      list.push({
        name: String(titleNode.text).trim(),
        link: this.absolute(linkNode.getHref),
        imageUrl: imgNode ? imgNode.attr("src") : ""
      });
    });
    return list;
  }

  parseSearch(doc) {
    const list = [];
    doc.select("li").forEach((item) => {
      const linkNode = item.selectFirst("a[href]");
      if (!linkNode) return;
      const imgNode = item.selectFirst("img");
      list.push({
        name: String(linkNode.attr("title") || linkNode.text).trim() || "Unknown",
        link: this.absolute(linkNode.getHref),
        imageUrl: imgNode ? imgNode.attr("src") : ""
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/top-novel/" + page + "?change_type=top_rated";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 && page < 100 };
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl + "/top-novel/" + page + "?change_type=view";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 && page < 100 };
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/sResults.php";
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseSearch(doc);
    return { list, hasNextPage: list.length > 0 && page < 100 };
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1");
    const coverNode = doc.selectFirst(".novel-cover a > img");
    let description = "";
    let author = "";
    const genre = [];
    let status = 5;
    doc.select(".novel-detail-item").forEach((item) => {
      const nameNode = item.selectFirst("h6");
      const bodyNode = item.selectFirst(".novel-detail-body");
      const name = nameNode ? String(nameNode.text).trim() : "";
      if (name === "Description") {
        description = bodyNode ? String(bodyNode.text).trim() : "";
      } else if (name === "Genre") {
        if (bodyNode) bodyNode.select("li").forEach((li) => genre.push(String(li.text).trim()));
      } else if (name === "Author(s)") {
        if (bodyNode) author = bodyNode.select("li").map((li) => String(li.text).trim()).join(", ");
      } else if (name === "Status") {
        status = this.statusFromText(bodyNode ? bodyNode.text : "");
      }
    });
    const chapters = [];
    doc.select("ul.chapter-chs > li > a[href]").forEach((item) => {
      const href = item.getHref || "";
      if (!href) return;
      chapters.push({
        name: String(item.text).trim() || "Chapter",
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: titleNode ? String(titleNode.text).trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("src") : "",
      description: description,
      author: author,
      genre: genre,
      status: status,
      chapters: chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const node = doc.selectFirst("#contentall");
    return node ? node.outerHtml : "";
  }

  cleanHtmlContent(html) {
    return String(html).split(/<br\s*\/?>\n?|<\/p>\n?|\n/i)
      .map((line) => line.replace(/<[^>]+>/g, "").trim())
      .filter(Boolean).join("\n");
  }

  getFilterList() {
    return [{ type_name: "TitleFilter", name: "Title", state: "" }];
  }

  getSourcePreferences() {
    return [];
  }
}
