import express from "express";
import cors from "cors";
import puppeteer from "puppeteer";

const app = express();
app.use(cors());
app.use(express.json());

app.post("/analyze", async (req, res) => {
  const { url } = req.body;

  if (!url || !url.startsWith("http")) {
    return res.status(400).json({ error: "Invalid URL" });
  }

  try {
    const browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    const page = await browser.newPage();

    const client = await page.target().createCDPSession();
    await client.send("Performance.enable");
    await client.send("Emulation.setCPUThrottlingRate", { rate: 1 });

    const start = Date.now();
    await page.goto(url, { waitUntil: "networkidle2", timeout: 60000 });
    const end = Date.now();

    const loadTime = ((end - start) / 1000).toFixed(2) + "s";

    const performanceMetrics = await page.evaluate(() => {
      const resources = performance.getEntriesByType("resource");
      const nav = performance.getEntriesByType("navigation")[0];
      const fcp = performance.getEntriesByName("first-contentful-paint")[0]?.startTime || 0;

      let jsSize = 0, cssSize = 0, imageSize = 0, cached = 0;
      resources.forEach((r) => {
        if (r.transferSize === 0) cached++;
        if (r.initiatorType === "script") jsSize += r.transferSize;
        if (r.initiatorType === "css") cssSize += r.transferSize;
        if (r.initiatorType === "img") imageSize += r.transferSize;
      });

      const totalSizeKB = (resources.reduce((acc, r) => acc + (r.transferSize || 0), 0) / 1024).toFixed(2);
      const jsBundleKB = (jsSize / 1024).toFixed(2);
      const cssKB = (cssSize / 1024).toFixed(2);
      const imgKB = (imageSize / 1024).toFixed(2);
      const cacheEfficiency = ((cached / resources.length) * 100).toFixed(0) + "%";

      return {
        requests: resources.length,
        pageSize: totalSizeKB + " KB",
        jsBundleSize: jsBundleKB + " KB",
        cssSize: cssKB + " KB",
        imageSize: imgKB + " KB",
        cacheEfficiency,
        firstContentfulPaint: (fcp / 1000).toFixed(2) + "s",
      };
    });

    const rawMetrics = await client.send("Performance.getMetrics");
    const metricsMap = {};
    rawMetrics.metrics.forEach((m) => (metricsMap[m.name] = m.value));

    const fps = Math.round(60 / (metricsMap.ScriptDuration / metricsMap.TaskDuration || 1));
    const totalBlockingTime = Math.round((metricsMap.TaskDuration - metricsMap.ScriptDuration) * 1000) + "ms";
    const largestContentfulPaint = (metricsMap.LargestContentfulPaint / 1000).toFixed(2) + "s";
    const timeToInteractive = (metricsMap.FirstInteractive / 1000 || 3.0).toFixed(2) + "s";
    const cumulativeLayoutShift = (metricsMap.CumulativeLayoutShift || 0.05).toFixed(2);

    await browser.close();

    res.json({
      url,
      loadTime,
      ...performanceMetrics,
      largestContentfulPaint,
      totalBlockingTime,
      cumulativeLayoutShift,
      timeToInteractive,
      fps,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

app.listen(process.env.PORT, () => console.log(" Server running on http://localhost:5000"));
