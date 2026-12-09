import { defineCollection, z } from "astro:content";

const videos = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    title_zh: z.string().optional(),
    title_en: z.string().optional(),
    youtube_id: z.string(),
    year: z.number().optional(),
    description: z.string().optional(),
    description_en: z.string().optional(),
    // Slug of the associated publication (e.g., "2024-hsu-condensation-shock").
    related_pub: z.string().optional(),
    // Slug of the alumni member whose thesis this video belongs to
    // (e.g., "yi-chieh-wang"); the card links to that thesis.
    related_thesis: z.string().optional(),
    tags: z.array(z.string()).default([]),
    order: z.number().default(0),
  }),
});

const publications = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    title_zh: z.string().optional(),
    title_en: z.string().optional(),
    authors: z.array(z.string()),
    venue: z.string(),
    venue_en: z.string().optional(),
    venue_short: z.string().optional(),
    year: z.number(),
    type: z.enum(["journal", "conference", "thesis", "preprint", "dataset"]),
    doi: z.string().optional(),
    // DOI of an associated open dataset (e.g., Mendeley Data) for this paper.
    data_doi: z.string().optional(),
    url: z.string().url().optional(),
    pdf: z.string().optional(),
    // Site-relative path or URL to the presentation slides for this entry
    // (e.g. /slides/isec2026/). Shown as a chip on the publications pages.
    slides: z.string().optional(),
    // Downloadable PDF of the slides (not the paper itself).
    slides_pdf: z.string().optional(),
    // Archived-slides DOI (e.g. Zenodo), without the https://doi.org/ prefix.
    slides_doi: z.string().optional(),
    bibtex: z.string().optional(),
    abstract: z.string().optional(),
    featured: z.boolean().default(false),
    tags: z.array(z.string()).default([]),
    // Latest available JCR Impact Factor (defaults to JCR 2023 unless specified).
    impact_factor: z.number().optional(),
    if_year: z.number().optional(),
    // Best (highest-quartile) JCR / Scopus subcategory ranking, formatted
    // "Q1 (5/108) Acoustics" or just "Q2 Mechanical Engineering" if rank
    // numbers are unknown.
    ranking: z.string().optional(),
    // Mark a journal as not indexed by JCR (no IF available).
    not_indexed: z.boolean().default(false),
  }),
});

const members = defineCollection({
  type: "content",
  schema: z.object({
    name_zh: z.string(),
    name_en: z.string(),
    role: z.enum([
      "pi",
      "postdoc",
      "phd",
      "ms",
      "undergrad",
      "exchange",
      "research-assistant",
      "alumni",
    ]),
    email: z.string().email().optional(),
    photo: z.string().optional(),
    // 照片放大檢視時的說明（如口試合影感謝委員），中英各一
    photo_caption: z.string().optional(),
    photo_caption_en: z.string().optional(),
    affiliation: z.string().optional(),
    interests: z.array(z.string()).default([]),
    interests_en: z.array(z.string()).default([]),
    cv: z.string().optional(),
    homepage: z.string().url().optional(),
    google_scholar: z.string().url().optional(),
    orcid: z.string().optional(),
    joined: z.string().optional(),
    graduated: z.string().optional(),
    // 畢業學年度（民國，如 "113"）
    academic_year: z.string().optional(),
    // 取得學位（"碩士" / "博士"）
    degree: z.string().optional(),
    current_position: z.string().optional(),
    // 畢業去向類別（供去向統計圖）：升學 / 就業 / 其他
    destination_type: z
      .enum(["further-study", "industry", "other"])
      .optional(),
    // 校友學位論文題目（畢業主題）與 NDLTD 全文連結
    thesis: z.string().optional(),
    thesis_en: z.string().optional(),
    thesis_url: z.string().url().optional(),
    // 相關論文成果：對應 publications collection 的 slug（校友在學期間成果）
    related_pubs: z.array(z.string()).default([]),
    // 得獎（卡片顯示，連結得獎報導）
    award_zh: z.string().optional(),
    award_en: z.string().optional(),
    award_url: z.string().url().optional(),
    order: z.number().default(100),
  }),
});

const research = defineCollection({
  type: "content",
  schema: z.object({
    title_zh: z.string(),
    title_en: z.string(),
    summary: z.string(),
    summary_en: z.string().optional(),
    cover: z.string().optional(),
    order: z.number().default(100),
    related_publications: z.array(z.string()).default([]),
    active: z.boolean().default(true),
  }),
});

const courses = defineCollection({
  type: "content",
  schema: z.object({
    code: z.string().optional(),
    title_zh: z.string(),
    title_en: z.string().optional(),
    semester: z.string(),
    // 授課班級與上課時間（如「機械二乙」「星期一 第 7、8 節」）
    class_zh: z.string().optional(),
    // 本學期是否開課（false 時卡片與內頁不標「本學期」）
    active: z.boolean().default(true),
    // 過去開授的學期（不含本學期，如 ["114-1"]）；頁面與卡片顯示「已開授學期」
    past_semesters: z.array(z.string()).default([]),
    time_zh: z.string().optional(),
    // 課表已公布、尚未開學的下一次開課：列表頁排到最上面，卡片與內頁標「即將開課」。
    // 開學後把 semester 改成該學期、active 改回 true、原學期移進 past_semesters，並刪掉這一段。
    upcoming: z
      .object({
        semester: z.string(),
        class_zh: z.string().optional(),
        time_zh: z.string().optional(),
        room: z.string().optional(),
      })
      .optional(),
    summary: z.string().optional(),
    order: z.number().default(100),
    instructor: z.string(),
    level: z.enum(["undergrad", "grad", "both"]),
    // 必修或選修（依課程系統時間表的 ▲／★ 標記）
    requirement: z.enum(["required", "elective"]).optional(),
    credits: z.number().optional(),
    syllabus: z.string().optional(),
    materials: z
      .array(
        z.object({
          title: z.string(),
          file: z.string(),
          type: z.enum(["intro", "lecture", "lab", "exam", "other"]),
        }),
      )
      .default([]),
  }),
});

const software = defineCollection({
  type: "content",
  schema: z.object({
    name: z.string(),
    tagline: z.string(),
    language: z.enum(["julia", "python", "matlab", "fortran", "cpp", "other"]),
    license: z.string(),
    repo: z.string().url(),
    latest_release: z.string().optional(),
    docs: z.string().url().optional(),
    doi: z.string().optional(),
    citation: z.string().optional(),
    cover: z.string().optional(),
    featured: z.boolean().default(false),
  }),
});

const news = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    title_en: z.string().optional(),
    // 首頁近況區塊用的短標題（可省略人名）；未填則顯示 title / title_en
    title_home: z.string().optional(),
    title_home_en: z.string().optional(),
    date: z.date(),
    cover: z.string().optional(),
    tags: z.array(z.string()).default([]),
  }),
});

const projects = defineCollection({
  type: "content",
  schema: z.object({
    title_zh: z.string(),
    title_en: z.string().optional(),
    funder: z.string(),
    grant_id: z.string().optional(),
    period_start: z.string(),
    period_end: z.string(),
    pi: z.string(),
    co_pis: z.array(z.string()).default([]),
    summary: z.string(),
    summary_en: z.string().optional(),
    // 計畫總經費（單位：千元 NTD）— optional
    budget_twd: z.number().optional(),
    active: z.boolean().default(true),
    // 計畫種類：研究（國科會等）/ 教學（教育部教學實踐）/ 產學合作
    category: z.enum(["research", "teaching", "industry"]).default("research"),
    // 該計畫產出之論文（publications slug 陣列）
    related_pubs: z.array(z.string()).default([]),
  }),
});

const awards = defineCollection({
  type: "content",
  schema: z.object({
    title_zh: z.string(), // 作品／事由
    title_en: z.string().optional(),
    date: z.string(), // YYYY 或 YYYY-MM
    award_zh: z.string(), // 名次／獎項
    award_en: z.string().optional(),
    event_zh: z.string(), // 競賽／頒獎單位
    event_en: z.string().optional(),
    recipients: z.array(z.string()).default([]),
    advisor: z.string().optional(),
    related_pub: z.string().optional(), // publications slug
    url: z.string().url().optional(), // 得獎報導
    // 得獎相關照片（作品照、合照…），src 指向 /images/awards/...
    images: z
      .array(z.object({ src: z.string(), alt: z.string().optional() }))
      .default([]),
  }),
});

// Conference presentations, invited talks, and seminars. One entry per talk;
// the deck itself lives under public/slides/<id>/ and `slides` points at it.
const talks = defineCollection({
  type: "content",
  schema: z.object({
    title: z.string(),
    title_zh: z.string().optional(),
    authors: z.array(z.string()).default([]),
    date: z.date(),
    venue: z.string(),
    venue_en: z.string().optional(),
    talk_type: z.enum(["oral", "invited", "poster", "seminar"]).default("oral"),
    // Site-relative path to the browsable deck (e.g. /slides/isec2026/).
    slides: z.string().optional(),
    pdf: z.string().optional(),
    // Archived-slides DOI (e.g. Zenodo), without the https://doi.org/ prefix.
    doi: z.string().optional(),
    cover: z.string().optional(),
    // Slug of the associated publication, if any.
    related_pub: z.string().optional(),
    tags: z.array(z.string()).default([]),
  }),
});

export const collections = {
  videos,
  publications,
  talks,
  members,
  awards,
  research,
  courses,
  software,
  news,
  projects,
};
