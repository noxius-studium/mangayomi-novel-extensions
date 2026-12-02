const mangayomiSources = [
  {
    "name": "Ranobes",
    "id": 1468089432,
    "baseUrl": "https://ranobes.top",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://ranobes.top/",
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
    "notes": "Ported from IReader. window.__DATA__ chapter JSON across pages with retry.",
    "pkgPath": "novel/src/en/ranobes_ireader.js"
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
      "Cache-Control": "max-age=0",
      "User-Agent": "Mozilla/5.0 (Linux; Android 11; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.91 Mobile Safari/537.36"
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

  async requestPostText(url, headers, body) {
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

  link(node) {
    if (!node) return "";
    const href = node.getHref || node.attr("href") || "";
    return this.absolute(typeof href === "string" ? href : String(href));
  }

  parseDate(value) {
    const text = String(value || "").trim();
    if (!text) return "0";
    const relative = text.match(/(\d+)\s*(second|sec|minute|min|hour|day|week|month|year)s?\s*ago/i);
    if (relative) {
      const amount = parseInt(relative[1], 10);
      const unit = relative[2].toLowerCase();
      const factors = { second: 1000, sec: 1000, minute: 60000, min: 60000, hour: 3600000, day: 86400000, week: 604800000, month: 2592000000, year: 31536000000 };
      return String(Date.now() - amount * (factors[unit] || 0));
    }
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? String(parsed) : "0";
  }

  parseCover(style) {
    const text = String(style || "");
    const marker = "background-image: url(";
    const start = text.indexOf(marker);
    if (start < 0) return "";
    const rest = text.slice(start + marker.length);
    return rest.split(")")[0].replace(/['"]/g, "");
  }

  parseList(doc, selector, kind) {
    const list = [];
    doc.select(selector).forEach((item) => {
      let nameNode;
      let linkNode;
      let cover = "";
      let description = "";
      if (kind === "popular") {
        nameNode = item.selectFirst(".title");
        linkNode = item.selectFirst(".title a");
        const coverNode = item.selectFirst(".fit-cover img");
        cover = coverNode ? this.absolute(coverNode.attr("src") || "") : "";
        description = item.selectFirst(".moreless__full") ? item.selectFirst(".moreless__full").text : "";
      } else if (kind === "search") {
        nameNode = item.selectFirst(".title a:not(span)") || item.selectFirst(".title a");
        linkNode = item.selectFirst(".title a");
        cover = this.parseCover(item.selectFirst(".cont-in .cover") ? item.selectFirst(".cont-in .cover").attr("style") : "");
        description = item.selectFirst(".cont-in div") ? item.selectFirst(".cont-in div").text : "";
      } else {
        nameNode = item.selectFirst(".title");
        linkNode = item.selectFirst("a");
        cover = this.parseCover(item.selectFirst("figure") ? item.selectFirst("figure").attr("style") : "");
      }
      if (!nameNode || !linkNode) return;
      const name = String(nameNode.text || "").trim();
      if (!name) return;
      list.push({ name, link: this.link(linkNode), imageUrl: cover, description });
    });
    return list;
  }

  async getPopular(page) {
    const slug = "/ranking/cstart=" + page + "&ajax=true";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, ".rank-story", "popular");
    return { list, hasNextPage: list.length > 0 && !doc.selectFirst(".ranking__empty") };
  }

  async getLatestUpdates(page) {
    const slug = "/novels/page/" + page + "/";
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, ".short-cont", "latest");
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst(".icon-right") };
  }

  async search(query, page) {
    const slug = "/index.php?do=search&subaction=search&search_start=0&full_search=0&result_from=1&story=" + encodeURIComponent(query || "");
    const doc = await this.requestDoc(slug, this.getHeaders(slug));
    const list = this.parseList(doc, ".shortstory", "search");
    return { list, hasNextPage: list.length > 0 && !!doc.selectFirst(".ranking__empty") };
  }

  dataPayload(html) {
    const text = String(html || "");
    const marker = "window.__DATA__ = ";
    const start = text.indexOf(marker);
    if (start < 0) return null;
    const from = start + marker.length;
    const end = text.indexOf("</script>", from);
    try {
      return JSON.parse(text.slice(from, end >= 0 ? end : undefined).trim());
    } catch (error) {
      return null;
    }
  }

  async getDetail(url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    const titleNode = doc.selectFirst("h1.title");
    const authorNode = doc.selectFirst(".tag_list a");
    const coverNode = doc.selectFirst(".r-fullstory-poster a");
    const descNode = doc.selectFirst(".cont-in .showcont-h .moreless__full");
    const genre = doc.select("#mc-fs-genre .links a").map((item) => item.text);
    const statusNode = doc.selectFirst(".r-fullstory-spec .grey");
    const statusText = statusNode ? String(statusNode.text || "").replace(/[\t\n]/g, "") : "";
    const status = statusText === "Completed" ? 1 : statusText === "OnGoing" ? 0 : 0;

    const chapters = [];
    const bookId = (String(url).match(/\d+/) || [""])[0];
    if (bookId) {
      try {
        const firstUrl = "https://ranobes.net/chapters/" + bookId + "/page/1/";
        const payload = this.dataPayload(await this.requestText(firstUrl, this.getHeaders(firstUrl)));
        if (payload && payload.chapters) {
          const maxPage = Math.min(payload.pages_count || 1, 100);
          for (let p = 1; p <= maxPage; p++) {
            const pageUrl = this.source.baseUrl + "/chapters/" + (payload.book_id || bookId) + "/page/" + p + "/";
            const pagePayload = p === 1 ? payload : this.dataPayload(await this.requestText(pageUrl, this.getHeaders(pageUrl)));
            if (!pagePayload || !pagePayload.chapters) continue;
            pagePayload.chapters.forEach((chapter) => {
              chapters.push({
                name: chapter.title || "Chapter",
                url: this.absolute("/read-" + chapter.id + ".html"),
                scanlator: "",
                dateUpload: chapter.date ? this.parseDate(chapter.date) : "0"
              });
            });
          }
          if (chapters.length) {
            chapters.reverse();
            return {
              name: titleNode ? titleNode.text : "", link: url,
              imageUrl: coverNode ? this.link(coverNode) : "",
              description: descNode ? descNode.text : "",
              author: authorNode ? authorNode.text : "", genre, status, chapters
            };
          }
        }
      } catch (error) {
        // Fall back to the plain chapter rows below.
      }
    }
    doc.select(".cat_line").forEach((item) => {
      const linkNode = item.selectFirst("a");
      if (!linkNode) return;
      chapters.push({
        name: linkNode.attr("title") || String(linkNode.text || "").trim(),
        url: this.link(linkNode),
        scanlator: "",
        dateUpload: "0"
      });
    });
    if (!chapters.length) {
      doc.select("#dle-content a").forEach((item) => {
        const nameNode = item.selectFirst("h6");
        if (!nameNode) return;
        chapters.push({
          name: String(nameNode.text || "").trim(),
          url: this.link(item),
          scanlator: "",
          dateUpload: "0"
        });
      });
    }
    chapters.reverse();
    return {
      name: titleNode ? titleNode.text : "",
      link: url,
      imageUrl: coverNode ? this.link(coverNode) : "",
      description: descNode ? descNode.text : "",
      author: authorNode ? authorNode.text : "",
      genre,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const doc = await this.requestDoc(url, this.getHeaders(url));
    return doc.select(".shortstory h1, .shortstory h3, .shortstory p")
      .map((item) => "<p>" + item.text + "</p>").join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/>\s+</g, ">\n<")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [
      { type_name: "TitleFilter", name: "Title", state: "" },
      {
        type_name: "SelectFilter",
        name: "Sort By:",
        state: 0,
        values: [{ name: "Latest", value: "latest" }, { name: "Popular", value: "popular" }]
      }
    ];
  }

  getSourcePreferences() {
    return [];
  }
}
