const mangayomiSources = [
  {
    "name": "NovelsOnline",
    "id": 1784899570,
    "baseUrl": "https://novelsonline.org",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://novelsonline.org/",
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
    "notes": "Behavioral port from IReader. top-novel listing and form POST detailed search.",
    "pkgPath": "novel/src/en/novelsonline_ireader.js"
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
      let href = linkNode.getHref || "";
      if (href.startsWith(this.source.baseUrl)) href = href.slice(this.source.baseUrl.length);
      list.push({
        name: String(titleNode.text).trim(),
        link: this.absolute(href),
        imageUrl: imgNode ? imgNode.attr("src") : ""
      });
    });
    return list;
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/top-novel/" + page;
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = this.parseList(doc);
    return { list, hasNextPage: list.length > 0 };
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    const url = this.source.baseUrl + "/detailed-search";
    const headers = Object.assign({}, this.getHeaders(url), { "Content-Type": "application/x-www-form-urlencoded" });
    const body = await cfRetry(async () => {
      const response = await this.client.post(url, headers, "keyword=" + encodeURIComponent(query) + "&search=1");
      if (!response || response.statusCode !== 200) {
        throw new Error("Search HTTP " + (response ? response.statusCode : "none"));
      }
      return response.body;
    }, 3, 700);
    const list = this.parseList(new Document(body));
    return { list, hasNextPage: false };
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
      } else if (name === "Artist(s)") {
        if (bodyNode) {
          const artist = bodyNode.select("li").map((li) => String(li.text).trim()).join(", ");
          if (artist && artist !== "N/A" && !author) author = artist;
        }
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
