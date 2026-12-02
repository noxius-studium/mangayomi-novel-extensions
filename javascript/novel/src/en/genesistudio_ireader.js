const mangayomiSources = [
{
  "name": "GenesisStudio",
  "id": 2855611798,
  "baseUrl": "https://genesistudio.com",
  "lang": "en",
  "typeSource": "single",
  "iconUrl": "https://www.google.com/s2/favicons?sz=256&domain=https://genesistudio.com/",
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
  "notes": "Ported from IReader. Directus/Supabase JSON API with viewer fallback and retry logic.",
  "pkgPath": "novel/src/en/genesistudio_ireader.js"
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

  parseNovelList(payload) {
    const list = [];
    const rows = Array.isArray(payload) ? payload : [];
    rows.forEach((row) => {
      const title = row && row.novel_title;
      const abbr = row && row.abbreviation;
      if (!title || !abbr) return;
      let imageUrl = "";
      if (row.cover) {
        imageUrl = "https://api.genesistudio.com/storage/v1/object/public/directus/" + row.cover + ".png";
      }
      list.push({ name: title, link: this.absolute("/novels/" + abbr), imageUrl });
    });
    return { list, hasNextPage: false };
  }

  async getPopular(page) {
    if (Number(page) > 1) return { list: [], hasNextPage: false };
    const url = this.source.baseUrl + "/api/directus/novels?status=published&fields=[\"cover\",\"novel_title\",\"abbreviation\"]&limit=-1";
    return this.parseNovelList(await this.requestJson(url, this.getHeaders(url)));
  }

  async getLatestUpdates(page) {
    return await this.getPopular(page);
  }

  async search(query, page) {
    if (Number(page) > 1) return { list: [], hasNextPage: false };
    const url = this.source.baseUrl + "/api/novels/search?title=" + encodeURIComponent(String(query || ""));
    return this.parseNovelList(await this.requestJson(url, this.getHeaders(url)));
  }

  async getDetail(url) {
    const parts = url.split("/novels/");
    const abbr = parts.length > 1 ? parts[1].split(/[?#]/)[0] : url.split("/").filter(Boolean).pop();
    const api = this.source.baseUrl + "/api/directus/novels/by-abbreviation/" + encodeURIComponent(abbr || "");
    let info;
    try {
      info = await this.requestJson(api, this.getHeaders(url));
    } catch (error) {
      info = {};
    }
    const serialization = String(info.serialization || "").toLowerCase();
    let status = 5;
    if (serialization === "ongoing") status = 0;
    else if (serialization === "completed") status = 1;
    let cover = "";
    if (info.cover) {
      let ext = "png";
      try {
        const fileUrl = this.source.baseUrl + "/api/directus-file/" + encodeURIComponent(info.cover);
        const file = await this.requestJson(fileUrl, this.getHeaders(url));
        const mime = String(file.type || "");
        if (mime.includes("gif")) ext = "gif";
        else if (mime.includes("jpeg") || mime.includes("jpg")) ext = "jpg";
        else if (mime.includes("webp")) ext = "webp";
      } catch (error) {
        ext = "png";
      }
      cover = "https://api.genesistudio.com/storage/v1/object/public/directus/" + info.cover + "." + ext;
    }
    const chapters = [];
    try {
      const chapterUrl = this.source.baseUrl + "/api/novels-chapter/" + encodeURIComponent(String(info.id || ""));
      const payload = await this.requestJson(chapterUrl, this.getHeaders(url));
      const rows = payload && payload.data && payload.data.chapters ? payload.data.chapters : [];
      rows.forEach((row) => {
        const title = row.chapter_title || "Chapter";
        const name = row.isUnlocked === false ? "🔒 " + title : title;
        chapters.push({
          name,
          url: this.absolute("/viewer/" + row.id),
          scanlator: "",
          dateUpload: "0"
        });
      });
    } catch (error) {
      // Fall back to the viewer links rendered in the page.
    }
    if (!chapters.length) {
      try {
        const doc = await this.requestDoc(url, this.getHeaders(url));
        doc.select("a[href*=/viewer/]").forEach((a) => {
          const href = a.getHref || a.attr("href");
          if (!href) return;
          chapters.push({
            name: String(a.text || "Chapter").trim(),
            url: this.absolute(href),
            scanlator: "",
            dateUpload: "0"
          });
        });
      } catch (error) {
        // Leave the chapter list empty.
      }
    }
    return {
      name: info.novel_title || "",
      link: url,
      imageUrl: cover,
      description: info.synopsis || "",
      author: info.author || "",
      genre: [],
      status,
      chapters
    };
  }

  async extractCredentials(pageUrl) {
    const doc = await this.requestDoc(pageUrl, this.getHeaders(pageUrl));
    let scripts = doc.select("head script[src]");
    if (!scripts.length) scripts = doc.select("script[src]");
    for (let i = 0; i < scripts.length; i++) {
      const src = scripts[i].attr("src");
      if (!src) continue;
      const scriptUrl = this.absolute(src);
      let text;
      try {
        text = await this.requestText(scriptUrl, this.getHeaders(scriptUrl));
      } catch (error) {
        continue;
      }
      if (!text.includes("sb_publishable")) continue;
      const segments = text.split(";");
      for (let j = 0; j < segments.length; j++) {
        if (!segments[j].includes("sb_publishable")) continue;
        const pieces = segments[j].split("\"");
        for (let k = 0; k < pieces.length; k++) {
          if (pieces[k].startsWith("https")) this.supabaseUrl = pieces[k];
          else if (pieces[k].includes("sb_publishable")) this.supabaseApiKey = pieces[k];
        }
        break;
      }
      if (this.supabaseApiKey && this.supabaseUrl) return;
    }
  }

  async getHtmlContent(name, url) {
    const pieces = url.split("/viewer/");
    const chapterId = pieces.length > 1 ? pieces[1].split(/[?#]/)[0] : "";
    if (!chapterId) return "<p>Chapter unavailable.</p>";
    if (!this.supabaseApiKey || !this.supabaseUrl) {
      try {
        await this.extractCredentials(this.source.baseUrl + "/viewer/" + chapterId);
      } catch (error) {
        // Credentials stay unset, handled below.
      }
    }
    if (!this.supabaseApiKey || !this.supabaseUrl) {
      return "<p>Failed to extract API credentials. Please read in WebView.</p>";
    }
    const api = this.supabaseUrl.replace(/\/$/, "")
      + "/rest/v1/chapters?select=id,chapter_title,chapter_number,chapter_content,status,novel&id=eq."
      + encodeURIComponent(chapterId) + "&status=eq.released";
    const headers = this.getHeaders(url);
    headers["apikey"] = this.supabaseApiKey;
    headers["x-client-info"] = "supabase-ssr/0.7.0 createBrowserClient";
    let rows;
    try {
      rows = await this.requestJson(api, headers);
    } catch (error) {
      return "<p>Chapter not found or locked.</p>";
    }
    if (!rows || !rows.length) return "<p>Chapter not found or locked.</p>";
    const content = String((rows[0] && rows[0].chapter_content) || "");
    return content.split("\n").map((line) => line.trim()).filter(Boolean)
      .map((line) => "<p>" + line + "</p>").join("\n");
  }

  getFilterList() {
    return [
      { type_name: "GroupFilter", name: "Title", state: [] }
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
