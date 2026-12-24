import fs from "node:fs";
export default {
  site: "https://boxizen.github.io",
  output: "static",
  integrations: [
    {
      name: "public-scope",
      hooks: {
        "astro:build:done": ({ dir, pages }) => {
          if (process.env.PUBLIC_PREVIEW_SECTIONS === "true") return;
          const html = ["index.html", "404.html"]
            .map((file) => fs.readFileSync(new URL(file, dir), "utf8"))
            .join("\n");
          if (
            pages.length !== 2 ||
            /本地预览|href=["']\/(posts|trips|projects|takes)\b/.test(html)
          )
            throw Error("生产页面包含预览内容");
          const assets = new URL("blog-assets/", dir);
          if (fs.existsSync(assets))
            for (const name of fs.readdirSync(assets)) {
              if (!html.includes("/blog-assets/" + name))
                fs.unlinkSync(new URL(name, assets));
            }
        },
      },
    },
  ],
};
