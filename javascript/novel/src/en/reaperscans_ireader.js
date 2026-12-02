const mangayomiSources = [
  {
    "name": "ReaperScans",
    "id": 3606176511,
    "baseUrl": "https://reaperscans.com",
    "lang": "en",
    "typeSource": "single",
    "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://reaperscans.com/",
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
    "notes": "Ported from IReader. JSON query API series/chapters with media URL resolution.",
    "pkgPath": "novel/src/en/reaperscans_ireader.js"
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

  apiUrl(path) {
    return "https://api.reaperscans.com" + path;
  }

  mediaUrl(thumbnail) {
    const value = String(thumbnail || "");
    return value.startsWith("novels/") ? "https://media.reaperscans.com/file/4SRBHm/" + value : value;
  }

  parseNovels(doc, data, hasNext) {
    const list = [];
    data.forEach((novel) => {
      const title = novel.title;
      const slug = novel.series_slug;
      if (!title || !slug) return;
      list.push({
        name: title,
        link: this.source.baseUrl + "/series/" + slug,
        imageUrl: this.mediaUrl(novel.thumbnail)
      });
    });
    return { list, hasNextPage: list.length > 0 && hasNext };
  }

  async queryNovels(page, search) {
    const url = this.apiUrl("/query?page=" + page + "&perPage=20&series_type=Novel&query_string=" + encodeURIComponent(search || "") + "&order=desc&orderBy=created_at&adult=true&status=All&tags_ids=[]");
    const payload = JSON.parse(await this.requestText(url, this.getHeaders(url)));
    const data = payload.data || [];
    const meta = payload.meta || {};
    const lastPage = meta.last_page || 1;
    return this.parseNovels(null, data, page < lastPage);
  }

  async getPopular(page) {
    return await this.queryNovels(page, "");
  }

  async getLatestUpdates(page) {
    return await this.queryNovels(page, "");
  }

  async search(query, page) {
    return await this.queryNovels(page, query);
  }

  async getDetail(url) {
    const slug = String(url).split("/series/").pop().replace(/\/$/, "").split("/")[0];
    const seriesUrl = this.apiUrl("/series/" + encodeURIComponent(slug));
    const novel = JSON.parse(await this.requestText(seriesUrl, this.getHeaders(seriesUrl)));
    const statusText = novel.status || "";
    const status = /ongoing/i.test(statusText) ? 0 : /completed/i.test(statusText) ? 1 : 5;
    const genre = Array.isArray(novel.tags) ? novel.tags : [];

    const chaptersUrl = this.apiUrl("/chapters/" + encodeURIComponent(slug) + "?perPage=2147483647");
    const payload = JSON.parse(await this.requestText(chaptersUrl, this.getHeaders(chaptersUrl)));
    const chapters = [];
    (payload.data || []).forEach((chapter) => {
      if (!chapter.chapter_slug) return;
      chapters.push({
        name: chapter.chapter_name || "Chapter",
        url: this.source.baseUrl + "/series/" + slug + "/" + chapter.chapter_slug,
        scanlator: "",
        dateUpload: chapter.created_at ? this.parseDate(chapter.created_at) : "0"
      });
    });
    chapters.reverse();
    return {
      name: novel.title || "",
      link: url,
      imageUrl: this.mediaUrl(novel.thumbnail),
      description: novel.description || "",
      author: novel.author || "",
      genre,
      status,
      chapters
    };
  }

  async getHtmlContent(name, url) {
    const headers = this.getHeaders(url);
    headers.RSC = "1";
    const body = await this.requestText(url, headers);
    const text = String(body || "");
    const lines = text.split("\n");
    let start = lines.findIndex((line) => line.includes("<p"));
    if (start < 0) return "<p>" + text.replace(/<[^>]+>/g, "").trim() + "</p>";
    const prefixMatch = lines[start].match(/^([^<]*):([^<]*),/);
    let end = lines.length;
    if (prefixMatch) {
      const marker = lines[start].slice(prefixMatch[1].length, prefixMatch[2].length + prefixMatch[1].length + 1);
      const repeated = lines.lastIndexOf(marker, lines.length - 1);
      if (repeated > start) end = repeated;
    }
    const content = lines.slice(start, end).join("\n");
    return content.split(/\n|<\/p>|<p>|<br\s*\/?>/i)
      .map((part) => part.replace(/<[^>]+>/g, "").trim())
      .filter((part) => part)
      .map((part) => "<p>" + part + "</p>")
      .join("\n");
  }

  cleanHtmlContent(html) {
    return String(html)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/\n{2,}/g, "\n");
  }

  getFilterList() {
    return [];
  }

  getSourcePreferences() {
    return [];
  }
}
