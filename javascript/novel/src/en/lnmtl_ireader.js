const mangayomiSources = [
{
  "name": "LnMtl",
  "id": 2458909371,
  "baseUrl": "https://lnmtl.com",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://lnmtl.com/",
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
  "notes": "Ported from IReader. Novel listing, prefetch JSON search, volume-chapter JSON, retry logic.",
  "pkgPath": "novel/src/en/lnmtl_ireader.js"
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

  listingUrl(orderBy, order, page) {
    return this.source.baseUrl + "/novel?orderBy=" + orderBy + "&order=" + order
      + "&filter=all&page=" + (Number(page) || 1);
  }

  parseList(doc) {
    const list = [];
    doc.select(".media").forEach((item) => {
      const link = item.selectFirst(".media-title a[href]");
      if (!link) return;
      const img = item.selectFirst("img");
      const imageUrl = img ? img.attr("src") || "" : "";
      list.push({
        name: String(link.text || "").trim(),
        link: this.absolute(link.getHref || link.attr("href")),
        imageUrl
      });
    });
    const next = doc.selectFirst(".pagination li:last-child:not(.disabled)");
    return { list, hasNextPage: !!next };
  }

  scriptText(doc) {
    return doc.select("script").map((node) => node.text || node.outerHtml || "").join("\n");
  }

  parseChapterRows(payload) {
    const rows = payload && Array.isArray(payload.data) ? payload.data : [];
    return rows.map((row) => ({
      name: row.title || "Chapter",
      url: this.absolute(row.url || ""),
      scanlator: "",
      dateUpload: String(row.updated_at ? Date.parse(row.updated_at) || 0 : 0),
      number: Number(row.number) || 0
    })).filter((chapter) => chapter.url);
  }

  async getPopular(page) {
    const url = this.listingUrl("favourites", "desc", page);
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    const url = this.listingUrl("date", "desc", page);
    return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
  }

  async search(query, page, filters) {
    const text = String(query || "").trim();
    if (!text) {
      const orderByList = ["favourites", "name", "date"];
      const orderList = ["desc", "asc"];
      const statusList = ["all", "ongoing", "finished"];
      const sortIndex = filters && filters[1] ? Number(filters[1].state) || 0 : 0;
      const selects = filters && filters.length >= 4 ? filters : [];
      const orderIndex = selects.length > 2 ? Number(selects[2].state) || 0 : 0;
      const statusIndex = selects.length > 3 ? Number(selects[3].state) || 0 : 0;
      const url = this.listingUrl(orderByList[sortIndex] || "favourites",
        orderList[orderIndex] || "desc", page).replace("filter=all", "filter=" + (statusList[statusIndex] || "all"));
      return this.parseList(await this.requestDoc(url, this.getHeaders(url)));
    }
    try {
      const home = await this.requestText(this.source.baseUrl, this.getHeaders(this.source.baseUrl));
      const doc = new Document(home);
      const match = this.scriptText(doc).match(/prefetch:\s*\/(.*?\.json)/);
      if (!match) return { list: [], hasNextPage: false };
      const jsonUrl = this.source.baseUrl + "/" + match[1];
      const rows = JSON.parse(await this.requestText(jsonUrl, this.getHeaders(jsonUrl)));
      const lower = text.toLowerCase();
      const list = [];
      (Array.isArray(rows) ? rows : []).forEach((row) => {
        if (!row.name || !String(row.name).toLowerCase().includes(lower)) return;
        list.push({
          name: row.name,
          link: this.absolute("/novel/" + row.slug),
          imageUrl: row.image || ""
        });
      });
      return { list, hasNextPage: false };
    } catch (error) {
      return { list: [], hasNextPage: false };
    }
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("span.novel-name");
    const coverNode = doc.selectFirst(".media-left img");
    const descriptionNode = doc.selectFirst(".description p");
    const scripts = this.scriptText(doc);
    const chapters = [];
    try {
      const firstMarker = scripts.indexOf("lnmtl.firstResponse = ");
      const volumeMarker = scripts.indexOf(";lnmtl.volumes");
      const firstJson = firstMarker >= 0 && volumeMarker > firstMarker
        ? scripts.slice(firstMarker + "lnmtl.firstResponse = ".length, volumeMarker) : "";
      const volMarker = scripts.indexOf("lnmtl.volumes = ");
      const routeMarker = scripts.indexOf(";lnmtl.route", volMarker);
      const volumesJson = volMarker >= 0
        ? scripts.slice(volMarker + "lnmtl.volumes = ".length,
            routeMarker > volMarker ? routeMarker : scripts.length) : "";
      const first = JSON.parse(firstJson);
      const volumes = JSON.parse(volumesJson);
      this.parseChapterRows(first).forEach((chapter) => chapters.push(chapter));
      for (let v = 0; v < volumes.length && v < 100; v++) {
        let currentPage = 1;
        let maxPage = 1;
        while (currentPage <= maxPage && currentPage <= 100) {
          const api = "https://lnmtl.com/chapter?page=" + currentPage + "&volumeId=" + volumes[v].id;
          const payload = JSON.parse(await this.requestText(api, this.getHeaders(api)));
          maxPage = Number(payload.last_page) || 1;
          this.parseChapterRows(payload).forEach((chapter) => chapters.push(chapter));
          currentPage++;
        }
      }
    } catch (error) {
      // Fall back to the declarative chapter selector.
    }
    if (!chapters.length) {
      doc.select(".table").forEach((item) => {
        const a = item.selectFirst("a[href]") || item.selectFirst(".chapter-link");
        if (!a) return;
        chapters.push({
          name: String(a.text || "").trim() || "Chapter",
          url: this.absolute(a.getHref || a.attr("href")),
          scanlator: "",
          dateUpload: "0"
        });
      });
      chapters.reverse();
    }
    return {
      name: titleNode ? String(titleNode.text || "").trim() : "",
      link: url,
      imageUrl: coverNode ? coverNode.attr("src") : "",
      description: descriptionNode ? String(descriptionNode.text || "").trim() : "",
      author: "",
      genre: [],
      status: 5,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst(".chapter-title");
    const parts = doc.select(".translated")
      .map((node) => String(node.text || "").trim()).filter(Boolean);
    const title = titleNode ? "<h2>" + String(titleNode.text || "").trim() + "</h2>" : "";
    return title + parts.map((text) => "<p>" + text + "</p>").join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Title", state: [] },
      {
        type_name: "SelectFilter",
        name: "Order by:",
        state: 0,
        values: [
          { name: "Favourites", value: "favourites" },
          { name: "Name", value: "name" },
          { name: "Date", value: "date" }
        ]
      },
      {
        type_name: "SelectFilter",
        name: "Sort",
        state: 0,
        values: [{ name: "Descending", value: "desc" }, { name: "Ascending", value: "asc" }]
      },
      {
        type_name: "SelectFilter",
        name: "Status",
        state: 0,
        values: [
          { name: "All", value: "all" },
          { name: "Ongoing", value: "ongoing" },
          { name: "Finished", value: "finished" }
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
