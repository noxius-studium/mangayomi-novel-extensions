const mangayomiSources = [
{
  "name": "LibRead",
  "id": 655124403,
  "baseUrl": "https://libread.com",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://libread.com/",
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
  "notes": "Ported from IReader. li-row listings, genre/sort paths, POST search, retry logic.",
  "pkgPath": "novel/src/en/libread_ireader.js"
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

  typeGenreValues = ["all", "/sort/latest-release/", "/sort/latest-release/chinese-novel/", "/sort/latest-release/korean-novel/", "/sort/latest-release/japanese-novel/", "/sort/latest-release/english-novel/", "genre", "/genre/Action/", "/genre/Adult/", "/genre/Adventure/", "/genre/Comedy/", "/genre/Drama/", "/genre/Eastern/", "/genre/Ecchi/", "/genre/Fantasy/", "/genre/Game/", "/genre/Gender+Bender/", "/genre/Harem/", "/genre/Historical/", "/genre/Horror/", "/genre/Josei/", "/genre/Martial+Arts/", "/genre/Mature/", "/genre/Mecha/", "/genre/Mystery/", "/genre/Psychological/", "/genre/Reincarnation/", "/genre/Romance/", "/genre/School+Life/", "/genre/Sci-fi/", "/genre/Seinen/", "/genre/Shoujo/", "/genre/Shounen+Ai/", "/genre/Shounen/", "/genre/Slice+of+Life/", "/genre/Smut/", "/genre/Sports/", "/genre/Supernatural/", "/genre/Tragedy/", "/genre/Wuxia/", "/genre/Xianxia/", "/genre/Xuanhuan/", "/genre/Yaoi/"];

  parseList(doc) {
    const list = [];
    doc.select(".li-row").forEach((item) => {
      const nameNode = item.selectFirst(".tit");
      const linkNode = item.selectFirst("h3 > a[href]");
      if (!nameNode || !linkNode) return;
      const img = item.selectFirst("img");
      const imageUrl = img ? img.attr("src") || "" : "";
      list.push({
        name: String(nameNode.text || "").trim(),
        link: this.absolute(linkNode.getHref || linkNode.attr("href")),
        imageUrl
      });
    });
    return { list, hasNextPage: list.length > 0 };
  }

  async getPopular(page) {
    const url = this.source.baseUrl + "/most-popular/" + (Number(page) || 1);
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    const url = this.source.baseUrl + "/sort/latest-novels/" + (Number(page) || 1);
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async search(query, page, filters) {
    const text = String(query || "").trim();
    if (text) {
      const body = "searchkey=" + encodeURIComponent(text);
      const response = await this.requestPost(this.source.baseUrl + "/search/", body, this.getHeaders(this.source.baseUrl));
      return this.parseList(new Document(response));
    }
    const typeGenre = filters && filters[1] ? Number(filters[1].state) || 0 : 0;
    const sort = filters && filters[2] ? Number(filters[2].state) || 0 : 0;
    const values = this.typeGenreValues;
    if (typeGenre > 0 && typeGenre !== 1 && typeGenre !== 6 && values[typeGenre]) {
      const url = this.source.baseUrl + values[typeGenre] + (Number(page) || 1);
      return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
    }
    if (sort > 0) return await this.getLatestUpdates(page);
    return await this.getPopular(page);
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1.tit");
    const coverNode = doc.selectFirst(".pic > img");
    let cover = coverNode ? coverNode.attr("src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    const authorNode = doc.selectFirst("dt[title=Author] + dd");
    const genreNode = doc.selectFirst("dt[title=Genre] + dd");
    const statusNode = doc.selectFirst("dt[title=Status] + dd");
    const statusText = statusNode ? statusNode.text : "";
    let status = 5;
    if (/complete/i.test(statusText)) status = 1;
    else if (/ongoing/i.test(statusText)) status = 0;
    const descriptionNode = doc.selectFirst(".inner");
    const genres = genreNode ? String(genreNode.text || "").split(/[,;]/).map((g) => g.trim()).filter(Boolean) : [];
    const chapters = [];
    doc.select("#idData > li").forEach((item) => {
      const a = item.selectFirst("a[href]");
      if (!a) return;
      const href = a.getHref || a.attr("href");
      if (!href) return;
      chapters.push({
        name: a.attr("title") || String(a.text || "").trim() || "Chapter",
        url: this.absolute(href),
        scanlator: "",
        dateUpload: "0"
      });
    });
    return {
      name: titleNode ? String(titleNode.text || "").trim() : "",
      link: url,
      imageUrl: cover,
      description: descriptionNode ? String(descriptionNode.text || "").trim() : "",
      author: authorNode ? String(authorNode.text || "").trim() : "",
      genre: genres,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const parts = doc.select("div.txt")
      .map((node) => String(node.text || "").trim())
      .filter((text) => text && !/libread/i.test(text));
    return parts.map((text) => "<p>" + text + "</p>").join("\n");
  }

  getFilterList() {
    const names = ["All", "═══NOVEL TYPES═══", "Chinese Novel", "Korean Novel", "Japanese Novel",
      "English Novel", "═══GENRES═══", "Action", "Adult", "Adventure", "Comedy", "Drama",
      "Eastern", "Ecchi", "Fantasy", "Game", "Gender Bender", "Harem", "Historical", "Horror",
      "Josei", "Martial Arts", "Mature", "Mecha", "Mystery", "Psychological", "Reincarnation",
      "Romance", "School Life", "Sci-fi", "Seinen", "Shoujo", "Shounen Ai", "Shounen",
      "Slice of Life", "Smut", "Sports", "Supernatural", "Tragedy", "Wuxia", "Xianxia",
      "Xuanhuan", "Yaoi"];
    const values = this.typeGenreValues;
    const genreOptions = names.map((label, i) => ({ name: label, value: values[i] }));
    return [
      { type_name: "GroupFilter", name: "Title", state: [] },
      { type_name: "SelectFilter", name: "Novel Type/Genre", state: 0, values: genreOptions },
      {
        type_name: "SelectFilter",
        name: "Sort By:",
        state: 0,
        values: [{ name: "Popular", value: "popular" }, { name: "Latest Novels", value: "latest" }]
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
