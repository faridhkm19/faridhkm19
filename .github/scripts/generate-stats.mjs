#!/usr/bin/env node
/**
 * Generates flat, GitHub-native / Swiss-grid Profile SVGs using embedded
 * Google Fonts Poppins (WOFF2 Latin Base64) so Poppins renders reliably
 * inside GitHub README <img> tags on every device.
 *
 * Outputs (into OUTPUT_DIR, default "dist"):
 *  - hero-dark.svg
 *  - hero-light.svg
 *  - github-analytics-dark.svg
 *  - github-analytics-light.svg
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "faridhkm19";
const TOKEN = process.env.GITHUB_TOKEN || "";
const OUTPUT_DIR = process.env.OUTPUT_DIR || "dist";
const IS_MOCK = process.argv.includes("--mock");

const FALLBACK_LANG_COLORS = {
  JavaScript: "#F1E05A",
  TypeScript: "#3178C6",
  Dart: "#00B4AB",
  Java: "#B07219",
  HTML: "#E34C26",
  CSS: "#563D7C",
  SCSS: "#C6538C",
  PLpgSQL: "#336790",
  Python: "#3572A5",
  Kotlin: "#A97BFF",
  Swift: "#F05138",
  PHP: "#4F5D95",
  SQL: "#E38C00",
  Shell: "#89E051",
  "C++": "#F34B7D",
  C: "#555555",
  Go: "#00ADD8",
  Rust: "#DEA584",
  Vue: "#41B883",
  Svelte: "#FF3E00",
};

const THEMES = {
  dark: {
    bg: "#0D1117",
    border: "#30363D",
    gridLine: "#21262D",
    textPrimary: "#F0F6FC",
    textSecondary: "#8B949E",
    textMuted: "#7D8590",
    textMeta: "#C9D1D9",
    slashColor: "#484F58",
    accent: "#E26D33",
  },
  light: {
    bg: "#FFFFFF",
    border: "#D0D7DE",
    gridLine: "#EAEEF2",
    textPrimary: "#1F2328",
    textSecondary: "#57606A",
    textMuted: "#656D76",
    textMeta: "#1F2328",
    slashColor: "#D0D7DE",
    accent: "#E26D33",
  },
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function formatNumber(num) {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}m`;
  if (num >= 10_000) return `${(num / 1_000).toFixed(1)}k`;
  return new Intl.NumberFormat("en-US").format(num);
}

function pluralize(count, singular, plural) {
  return `${formatNumber(count)} ${count === 1 ? singular : plural}`;
}

/**
 * Fetches Latin subset WOFF2 files for Poppins (400, 500, 700) from Google Fonts
 * and returns self-contained @font-face CSS rules with base64 data URIs.
 */
async function fetchPoppinsFontCss() {
  if (IS_MOCK) return "";

  try {
    const cssRes = await fetch(
      "https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;700&display=swap",
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        },
      }
    );
    if (!cssRes.ok) {
      throw new Error(`Google Fonts CSS HTTP ${cssRes.status}`);
    }

    const css = await cssRes.text();
    const latinBlocks = [];
    const blockRegex = /\/\*\s*latin\s*\*\/\s*@font-face\s*\{([^}]+)\}/g;
    let match;

    while ((match = blockRegex.exec(css)) !== null) {
      const body = match[1];
      const weightMatch = body.match(/font-weight:\s*(\d+)/);
      const urlMatch = body.match(/url\((https:\/\/[^)]+\.woff2)\)/);
      if (weightMatch && urlMatch) {
        latinBlocks.push({
          weight: weightMatch[1],
          url: urlMatch[1],
        });
      }
    }

    if (latinBlocks.length === 0) {
      throw new Error("No Latin WOFF2 blocks found in Google Fonts CSS");
    }

    const rules = await Promise.all(
      latinBlocks.map(async ({ weight, url }) => {
        const fontRes = await fetch(url);
        if (!fontRes.ok) {
          throw new Error(`Font download failed (${weight}): HTTP ${fontRes.status}`);
        }
        const buf = Buffer.from(await fontRes.arrayBuffer());
        const b64 = buf.toString("base64");
        return `@font-face{font-family:'Poppins';font-style:normal;font-weight:${weight};src:url('data:font/woff2;base64,${b64}') format('woff2');}`;
      })
    );

    console.log(`Embedded Poppins Latin WOFF2 weights: ${latinBlocks.map((b) => b.weight).join(", ")}`);
    return rules.join("\n      ");
  } catch (err) {
    console.warn(`Could not embed Poppins WOFF2 (${err.message}); falling back to system Poppins stack.`);
    return "";
  }
}

function computeStreaks(days) {
  if (!days || days.length === 0) {
    return { currentStreak: 0, longestStreak: 0 };
  }

  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longestStreak = 0;
  let running = 0;

  for (const day of sorted) {
    if (day.active) {
      running += 1;
      if (running > longestStreak) longestStreak = running;
    } else {
      running = 0;
    }
  }

  let currentStreak = 0;
  let idx = sorted.length - 1;
  if (idx >= 0 && !sorted[idx].active) {
    idx -= 1;
  }
  while (idx >= 0 && sorted[idx].active) {
    currentStreak += 1;
    idx -= 1;
  }

  return { currentStreak, longestStreak };
}

async function fetchViaGraphQL() {
  if (!TOKEN) return null;

  const query = `
    query($login: String!) {
      user(login: $login) {
        followers { totalCount }
        pullRequests { totalCount }
        issues { totalCount }
        contributionsCollection {
          totalCommitContributions
          restrictedContributionsCount
          contributionCalendar {
            totalContributions
            weeks {
              contributionDays {
                date
                contributionCount
              }
            }
          }
        }
        repositories(first: 100, ownerAffiliations: OWNER, isFork: false, orderBy: { field: UPDATED_AT, direction: DESC }) {
          totalCount
          nodes {
            stargazerCount
            forkCount
            languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
              edges {
                size
                node {
                  name
                  color
                }
              }
            }
          }
        }
      }
    }
  `;

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "faridhkm19-profile-stats",
    },
    body: JSON.stringify({ query, variables: { login: USERNAME } }),
  });

  if (!response.ok) {
    throw new Error(`GraphQL HTTP ${response.status}`);
  }

  const json = await response.json();
  if (json.errors && !json.data?.user) {
    throw new Error(`GraphQL errors: ${json.errors.map((e) => e.message).join("; ")}`);
  }

  const user = json.data?.user;
  if (!user) return null;

  const calendar = user.contributionsCollection?.contributionCalendar;
  const days = (calendar?.weeks || [])
    .flatMap((w) => w.contributionDays || [])
    .map((d) => ({ date: d.date, active: d.contributionCount > 0 }));

  const { currentStreak, longestStreak } = computeStreaks(days);

  const repos = user.repositories?.nodes || [];
  const totalStars = repos.reduce((sum, r) => sum + (r.stargazerCount || 0), 0);

  const langMap = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const color = edge.node.color || FALLBACK_LANG_COLORS[name] || "#E26D33";
      const prev = langMap.get(name) || { name, color, size: 0 };
      prev.size += edge.size;
      langMap.set(name, prev);
    }
  }

  return {
    totalContributions: calendar?.totalContributions ?? 0,
    currentStreak,
    longestStreak,
    totalRepos: user.repositories?.totalCount ?? repos.length,
    totalStars,
    totalPRs: user.pullRequests?.totalCount ?? 0,
    totalIssues: user.issues?.totalCount ?? 0,
    followers: user.followers?.totalCount ?? 0,
    languages: rankLanguages(langMap),
  };
}

async function fetchViaPublicFallback() {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "faridhkm19-profile-stats",
  };
  if (TOKEN) {
    headers.Authorization = `Bearer ${TOKEN}`;
  }

  const [userRes, reposRes, prRes, issueRes, contribRes] = await Promise.all([
    fetch(`https://api.github.com/users/${USERNAME}`, { headers }),
    fetch(`https://api.github.com/users/${USERNAME}/repos?per_page=100&type=owner`, { headers }),
    fetch(`https://api.github.com/search/issues?q=author:${USERNAME}+type:pr&per_page=1`, { headers }),
    fetch(`https://api.github.com/search/issues?q=author:${USERNAME}+type:issue&per_page=1`, { headers }),
    fetch(`https://github.com/users/${USERNAME}/contributions`, {
      headers: { "User-Agent": "faridhkm19-profile-stats" },
    }),
  ]);

  const user = userRes.ok ? await userRes.json() : {};
  const allRepos = reposRes.ok ? await reposRes.json() : [];
  const ownRepos = Array.isArray(allRepos) ? allRepos.filter((r) => !r.fork) : [];
  const prData = prRes.ok ? await prRes.json() : {};
  const issueData = issueRes.ok ? await issueRes.json() : {};

  const langMap = new Map();
  const langResponses = await Promise.all(
    ownRepos.slice(0, 40).map(async (repo) => {
      try {
        const res = await fetch(repo.languages_url, { headers });
        return res.ok ? await res.json() : {};
      } catch {
        return {};
      }
    })
  );

  for (const repoLangs of langResponses) {
    for (const [name, size] of Object.entries(repoLangs)) {
      const color = FALLBACK_LANG_COLORS[name] || "#E26D33";
      const prev = langMap.get(name) || { name, color, size: 0 };
      prev.size += Number(size) || 0;
      langMap.set(name, prev);
    }
  }

  let totalContributions = 0;
  const days = [];
  if (contribRes.ok) {
    const html = await contribRes.text();
    const totalMatch = html.match(/([\d,]+)\s+contributions?\s+in the last year/i);
    if (totalMatch) {
      totalContributions = Number(totalMatch[1].replace(/,/g, "")) || 0;
    }

    const cellRegex = /data-date="(\d{4}-\d{2}-\d{2})"[^>]*data-level="(\d+)"/g;
    let match;
    while ((match = cellRegex.exec(html)) !== null) {
      days.push({ date: match[1], active: Number(match[2]) > 0 });
    }
    if (days.length === 0) {
      const altRegex = /data-level="(\d+)"[^>]*data-date="(\d{4}-\d{2}-\d{2})"/g;
      while ((match = altRegex.exec(html)) !== null) {
        days.push({ date: match[2], active: Number(match[1]) > 0 });
      }
    }
  }

  const { currentStreak, longestStreak } = computeStreaks(days);
  const totalStars = ownRepos.reduce((sum, r) => sum + (r.stargazers_count || 0), 0);

  return {
    totalContributions,
    currentStreak,
    longestStreak,
    totalRepos: ownRepos.length || user.public_repos || 0,
    totalStars,
    totalPRs: prData.total_count ?? 0,
    totalIssues: issueData.total_count ?? 0,
    followers: user.followers ?? 0,
    languages: rankLanguages(langMap),
  };
}

function rankLanguages(langMap) {
  const entries = [...langMap.values()].filter((l) => l.size > 0);
  entries.sort((a, b) => b.size - a.size);
  const top = entries.slice(0, 6);
  const total = top.reduce((sum, l) => sum + l.size, 0) || 1;
  return top.map((l) => ({
    name: l.name,
    color: l.color,
    percent: (l.size / total) * 100,
  }));
}

function getMockStats() {
  return {
    totalContributions: 525,
    currentStreak: 48,
    longestStreak: 48,
    totalRepos: 6,
    totalStars: 0,
    totalPRs: 57,
    totalIssues: 0,
    followers: 12,
    languages: [
      { name: "Dart", color: "#00B4AB", percent: 67.1 },
      { name: "JavaScript", color: "#F1E05A", percent: 18.0 },
      { name: "HTML", color: "#E34C26", percent: 7.2 },
      { name: "Java", color: "#B07219", percent: 5.4 },
      { name: "CSS", color: "#563D7C", percent: 2.0 },
      { name: "PLpgSQL", color: "#336790", percent: 0.2 },
    ],
  };
}

function renderHeroSvg(mode, fontFaceCss) {
  const t = THEMES[mode];
  const fontBlock = fontFaceCss ? `${fontFaceCss}\n      ` : "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="136" viewBox="0 0 840 136" fill="none" role="img" aria-label="Farid Hakim — Web Developer and UI/UX Designer">
  <defs>
    <style type="text/css">
      ${fontBlock}.poppins { font-family: 'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; }
    </style>
  </defs>

  <rect x="0.5" y="0.5" width="839" height="135" rx="8" fill="${t.bg}" stroke="${t.border}" stroke-width="1" />

  <text x="36" y="66" class="poppins" font-size="35" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.8">Farid Hakim</text>
  <text x="36" y="96" class="poppins" font-size="14.5" font-weight="400" fill="${t.textSecondary}">
    Web Developer
    <tspan fill="${t.slashColor}">  /  </tspan>
    UI/UX Designer
  </text>

  <line x1="576" y1="28" x2="576" y2="108" stroke="${t.gridLine}" stroke-width="1" />

  <text x="804" y="49" text-anchor="end" class="poppins" font-size="12.5" font-weight="500" fill="${t.textMeta}">Jakarta, Indonesia</text>
  <text x="804" y="73" text-anchor="end" class="poppins" font-size="12.5" font-weight="500" fill="${t.accent}">faridev.vercel.app</text>
  <text x="804" y="96" text-anchor="end" class="poppins" font-size="12" font-weight="400" fill="${t.textMuted}">@${escapeXml(USERNAME)}</text>
</svg>
`;
}

function renderDashboardSvg(stats, mode, fontFaceCss) {
  const t = THEMES[mode];
  const today = new Date().toISOString().slice(0, 10);
  const fontBlock = fontFaceCss ? `${fontFaceCss}\n      ` : "";
  const langs = stats.languages.length > 0
    ? stats.languages
    : [{ name: "No data", color: t.accent, percent: 100 }];

  const barX = 488;
  const barY = 50;
  const barWidth = 324;
  const barHeight = 7;

  let cursor = barX;
  const segments = langs
    .map((lang, idx) => {
      const isLast = idx === langs.length - 1;
      const rawW = isLast
        ? Math.max(0, barX + barWidth - cursor)
        : Math.max(3, (lang.percent / 100) * barWidth);
      const drawW = isLast ? rawW : Math.max(1.5, rawW - 1.5);
      const rect = `    <rect x="${cursor.toFixed(2)}" y="${barY}" width="${drawW.toFixed(2)}" height="${barHeight}" fill="${escapeXml(lang.color)}" />`;
      cursor += rawW;
      return rect;
    })
    .join("\n");

  const legendItems = langs
    .map((lang, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = col === 0 ? 488 : 660;
      const rightX = col === 0 ? 640 : 812;
      const y = 92 + row * 34;
      const label = lang.name.length > 11 ? `${lang.name.slice(0, 10)}…` : lang.name;
      return `  <rect x="${x}" y="${y - 8.5}" width="8" height="8" rx="2" fill="${escapeXml(lang.color)}" />
  <text x="${x + 15}" y="${y}" class="poppins" font-size="12" font-weight="500" fill="${t.textPrimary}">${escapeXml(label)}</text>
  <text x="${rightX}" y="${y}" text-anchor="end" class="poppins" font-size="11.5" font-weight="400" fill="${t.textMuted}">${lang.percent.toFixed(1)}%</text>`;
    })
    .join("\n");

  const streakCaptionColor = stats.currentStreak > 0 ? t.accent : t.textMuted;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="840" height="216" viewBox="0 0 840 216" fill="none" role="img" aria-label="GitHub Analytics for ${escapeXml(USERNAME)}">
  <defs>
    <clipPath id="lang-bar-clip-${mode}">
      <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="3.5" />
    </clipPath>
    <style type="text/css">
      ${fontBlock}.poppins { font-family: 'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif; }
    </style>
  </defs>

  <rect x="0.5" y="0.5" width="839" height="215" rx="8" fill="${t.bg}" stroke="${t.border}" stroke-width="1" />

  <line x1="230" y1="1" x2="230" y2="215" stroke="${t.gridLine}" stroke-width="1" />
  <line x1="1" y1="108" x2="460" y2="108" stroke="${t.gridLine}" stroke-width="1" />
  <line x1="460" y1="1" x2="460" y2="215" stroke="${t.gridLine}" stroke-width="1" />

  <text x="28" y="34" class="poppins" font-size="12" font-weight="500" fill="${t.textSecondary}">Contributions (1Y)</text>
  <text x="28" y="72" class="poppins" font-size="29" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(formatNumber(stats.totalContributions))}</text>
  <text x="28" y="92" class="poppins" font-size="11" font-weight="400" fill="${t.textMuted}">Last 12 months</text>

  <text x="258" y="34" class="poppins" font-size="12" font-weight="500" fill="${t.textSecondary}">Longest Streak</text>
  <text x="258" y="72" class="poppins" font-size="29" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(stats.longestStreak)}d</text>
  <text x="258" y="92" class="poppins" font-size="11" font-weight="500" fill="${streakCaptionColor}">Current streak: ${escapeXml(stats.currentStreak)}d</text>

  <text x="28" y="142" class="poppins" font-size="12" font-weight="500" fill="${t.textSecondary}">Repositories</text>
  <text x="28" y="180" class="poppins" font-size="29" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(formatNumber(stats.totalRepos))}</text>
  <text x="28" y="200" class="poppins" font-size="11" font-weight="400" fill="${t.textMuted}">${escapeXml(pluralize(stats.totalStars, "star", "stars"))} earned</text>

  <text x="258" y="142" class="poppins" font-size="12" font-weight="500" fill="${t.textSecondary}">Pull Requests</text>
  <text x="258" y="180" class="poppins" font-size="29" font-weight="700" fill="${t.textPrimary}" letter-spacing="-0.6">${escapeXml(formatNumber(stats.totalPRs))}</text>
  <text x="258" y="200" class="poppins" font-size="11" font-weight="400" fill="${t.textMuted}">${escapeXml(pluralize(stats.totalIssues, "issue", "issues"))} opened</text>

  <text x="488" y="34" class="poppins" font-size="12" font-weight="500" fill="${t.textSecondary}">Top Languages</text>
  <text x="812" y="34" text-anchor="end" class="poppins" font-size="11" font-weight="400" fill="${t.textMuted}">@${escapeXml(USERNAME)}</text>

  <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="3.5" fill="${t.bg}" />
  <g clip-path="url(#lang-bar-clip-${mode})">
${segments}
  </g>

${legendItems}

  <text x="488" y="200" class="poppins" font-size="11" font-weight="400" fill="${t.textMuted}">Owned non-fork repos</text>
  <text x="812" y="200" text-anchor="end" class="poppins" font-size="11" font-weight="400" fill="${t.textMuted}">${escapeXml(today)}</text>
</svg>
`;
}

async function main() {
  let stats;
  if (IS_MOCK) {
    console.log("Running in --mock mode for local verification.");
    stats = getMockStats();
  } else {
    try {
      stats = await fetchViaGraphQL();
      if (!stats || stats.totalContributions === 0) {
        console.log("GraphQL returned incomplete contribution data; merging with public fallback...");
        const fallback = await fetchViaPublicFallback();
        stats = {
          ...fallback,
          ...(stats || {}),
          totalContributions: Math.max(stats?.totalContributions || 0, fallback.totalContributions),
          currentStreak: Math.max(stats?.currentStreak || 0, fallback.currentStreak),
          longestStreak: Math.max(stats?.longestStreak || 0, fallback.longestStreak),
          totalRepos: Math.max(stats?.totalRepos || 0, fallback.totalRepos),
          totalStars: Math.max(stats?.totalStars || 0, fallback.totalStars),
          totalPRs: Math.max(stats?.totalPRs || 0, fallback.totalPRs),
          totalIssues: Math.max(stats?.totalIssues || 0, fallback.totalIssues),
          languages: stats?.languages?.length ? stats.languages : fallback.languages,
        };
      }
    } catch (err) {
      console.warn(`GraphQL unavailable (${err.message}); using public API fallback.`);
      stats = await fetchViaPublicFallback();
    }
  }

  const poppinsCss = await fetchPoppinsFontCss();

  await mkdir(OUTPUT_DIR, { recursive: true });

  const files = [
    ["hero-dark.svg", renderHeroSvg("dark", poppinsCss)],
    ["hero-light.svg", renderHeroSvg("light", poppinsCss)],
    ["github-analytics-dark.svg", renderDashboardSvg(stats, "dark", poppinsCss)],
    ["github-analytics-light.svg", renderDashboardSvg(stats, "light", poppinsCss)],
  ];

  await Promise.all(
    files.map(([filename, content]) =>
      writeFile(path.join(OUTPUT_DIR, filename), content, "utf8")
    )
  );

  console.log(`Generated ${files.length} Poppins SVGs in "${OUTPUT_DIR}" for @${USERNAME}:`, {
    contributions: stats.totalContributions,
    longestStreak: stats.longestStreak,
    currentStreak: stats.currentStreak,
    repos: stats.totalRepos,
    stars: stats.totalStars,
    prs: stats.totalPRs,
    topLanguages: stats.languages.map((l) => `${l.name} (${l.percent.toFixed(1)}%)`),
  });
}

main().catch((err) => {
  console.error("Failed to generate profile SVGs:", err);
  process.exit(1);
});
