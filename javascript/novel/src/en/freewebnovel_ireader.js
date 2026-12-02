const mangayomiSources = [
{
  "name": "FreeWebNovel",
  "id": 1732155100,
  "baseUrl": "https://freewebnovel.com",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://freewebnovel.com/",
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
  "notes": "Ported from IReader. Sort pages, AJAX chapter pagination and retry logic.",
  "pkgPath": "novel/src/en/freewebnovel_ireader.js"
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

  hasNext(doc) {
    const links = doc.select("a");
    for (let i = 0; i < links.length; i++) {
      const text = String(links[i].text || "").trim();
      const cls = String(links[i].className || "");
      if (/next|›|»/i.test(text) || /next/i.test(cls)) return true;
    }
    return false;
  }

  labelText(doc, label) {
    const html = doc.outerHtml || "";
    const re = new RegExp("title=[\"']?" + label + "[\"']?[^>]*>([\\s\\S]*?)<\\/(?:p|div|span|td|li)>", "i");
    const match = html.match(re);
    if (!match) return "";
    return String(match[1]).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  async listPage(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const list = [];
    doc.select("div.ul-list1 div.li-row").forEach((item) => {
      const link = item.selectFirst("div.txt a[href]") || item.selectFirst("a[href]");
      if (!link) return;
      const imageNode = item.selectFirst("div.pic img");
      let imageUrl = imageNode ? imageNode.attr("src") || imageNode.attr("data-src") : "";
      if (imageUrl.startsWith("//")) imageUrl = "https:" + imageUrl;
      const name = link.attr("title") || String(link.text || "").trim();
      const href = link.getHref || link.attr("href");
      if (name && href) list.push({ name, link: this.absolute(href), imageUrl });
    });
    return { list, hasNextPage: list.length > 0 && this.hasNext(doc) };
  }

  async sortListing(kind, page) {
    const safePage = Math.max(1, Number(page) || 1);
    const url = this.source.baseUrl + "/sort/" + kind + (safePage === 1 ? "" : "/" + safePage);
    return await this.listPage(url);
  }

  async getPopular(page) {
    return await this.sortListing("most-popular", page);
  }

  async getLatestUpdates(page) {
    return await this.sortListing("latest-release", page);
  }

  async search(query, page, filters) {
    const text = String(query || "").trim();
    if (!text) return await this.sortListing("latest-release", page);
    const url = this.source.baseUrl + "/search?keyword=" + encodeURIComponent(text);
    return await this.listPage(url);
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("div.m-desc h1.tit");
    const coverNode = doc.selectFirst("div.m-book1 div.pic img");
    let cover = coverNode ? coverNode.attr("src") || coverNode.attr("data-src") : "";
    if (cover.startsWith("//")) cover = "https:" + cover;
    if (cover && !cover.startsWith("http")) cover = this.absolute(cover);
    const descriptions = doc.select("div.inner p").map((p) => String(p.text || "").trim());
    const statusText = this.labelText(doc, "Status");
    let status = 5;
    if (/complete/i.test(statusText)) status = 1;
    else if (/ongoing|on-going/i.test(statusText)) status = 0;
    const authorNode = doc.selectFirst("div.right a.a1");
    const author = authorNode ? authorNode.attr("title") || authorNode.text : "";
    const genres = this.labelText(doc, "Genre").split(",").map((g) => g.trim()).filter(Boolean);
    const chapters = [];
    const staticChapters = doc.select("div.m-newest2 ul.ul-list5 li");
    staticChapters.forEach((item) => {
      const a = item.selectFirst("a[href]");
      if (!a) return;
      chapters.push({
        name: a.attr("title") || String(a.text || "").trim(),
        url: this.absolute(a.getHref || a.attr("href")),
        scanlator: "",
        dateUpload: "0"
      });
    });
    // IReader paginates the full chapter list through ?ajax=chapters&page=N.
    let page = 1;
    let totalPage = 1;
    while (page <= totalPage && page <= 200) {
      const apiUrl = url + "?ajax=chapters&page=" + page + "&pageSize=200";
      let payload;
      try {
        payload = JSON.parse(await this.requestText(apiUrl, this.getHeaders(apiUrl)));
      } catch (error) {
        break;
      }
      totalPage = Number(payload && payload.totalPage) || 1;
      const html = (payload && payload.html) || "";
      const chapterDoc = new Document("<ul>" + html + "</ul>");
      chapterDoc.select("li").forEach((item) => {
        const a = item.selectFirst("a[href]");
        if (!a) return;
        const name = a.attr("title") || String(a.text || "").trim();
        const href = a.getHref || a.attr("href");
        chapters.push({ name, url: this.absolute(href), scanlator: "", dateUpload: "0" });
      });
      page++;
    }
    const seen = {};
    const unique = chapters.filter((ch) => {
      if (seen[ch.url]) return false;
      seen[ch.url] = true;
      return true;
    });
    return {
      name: titleNode ? titleNode.text : "",
      link: url,
      imageUrl: cover,
      description: descriptions.join("\n"),
      author,
      genre: genres,
      status,
      chapters: unique
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const parts = doc.select("div.txt #article h4, div.txt #article p")
      .map((node) => String(node.text || "").trim())
      .filter(Boolean);
    return parts.map((part) => "<p>" + part + "</p>").join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Genres", state: [] },
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [
          { name: "Latest", value: "latest-release" },
          { name: "Popular", value: "most-popular" },
          { name: "New Novels", value: "latest-novel" }
        ]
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
