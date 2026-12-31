import { describe, expect, test } from "bun:test";
import { parseVideo, PLAYER_ORIGINS, playerUrl, watchUrl } from "./video";

const ID = "aB3_-xYz901";
const player = (address: string) => {
  const video = parseVideo(address);
  return video && playerUrl(video);
};

describe("a video's address", () => {
  test("YouTube, in all its forms", () => {
    const plain = `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&playsinline=1`;
    for (const address of [
      `https://www.youtube.com/watch?v=${ID}`,
      `http://youtube.com/watch?feature=share&v=${ID}&list=PL123`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}?si=abc`,
      `https://www.youtube.com/live/${ID}`,
      `https://www.youtube.com/embed/${ID}/`,
      `https://www.youtube.com/shorts/${ID}`,
    ]) expect(player(address), address).toBe(plain);
    expect(parseVideo(`https://www.youtube.com/shorts/${ID}`)?.tall).toBe(true);
  });

  test("Vimeo, an unlisted video's key included", () => {
    expect(player("https://vimeo.com/76979871")).toBe("https://player.vimeo.com/video/76979871?autoplay=1&dnt=1");
    for (const address of ["https://vimeo.com/76979871/ab12cd34ef#t=1m5s", "https://player.vimeo.com/video/76979871?h=ab12cd34ef#t=65s"]) {
      expect(player(address), address).toBe("https://player.vimeo.com/video/76979871?autoplay=1&dnt=1&h=ab12cd34ef#t=65s");
      expect(watchUrl(parseVideo(address)!)).toBe("https://vimeo.com/76979871/ab12cd34ef#t=65s");
    }
  });

  test("where it starts", () => {
    const start = (t: string) => parseVideo(`https://youtu.be/${ID}?${t}`)!.start;
    expect(["t=90", "t=90s", "start=90", "t=1m30s", "t=1h2m3s", "t=soon", "t=-5", "t=", ""].map(start)).toEqual([90, 90, 90, 90, 3723, 0, 0, 0, 0]);
    expect(watchUrl(parseVideo(`https://youtu.be/${ID}?t=90`)!)).toBe(`https://www.youtube.com/watch?v=${ID}&t=90s`);
  });

  test("nothing else is a video", () => {
    for (const address of [
      "https://example.com/watch?v=" + ID,
      `https://youtube.com.evil.example/watch?v=${ID}`,
      `https://evil.example/https://youtu.be/${ID}`,
      `https://www.youtube.com@evil.example/watch?v=${ID}`,
      `https://user@www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com:8443/watch?v=${ID}`,
      `javascript://www.youtube.com/watch?v=${ID}`,
      `//www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com/redirect?v=${ID}&q=x`,
      "https://www.youtube.com/watch?v=short",
      `https://www.youtube.com/watch?v=${ID}%22onload`,
      `https://www.youtube.com/embed/../${ID}`,
      "https://www.youtube.com/embed/videoseries?list=PL1",
      "https://www.youtube.com/@channel",
      "https://i.ytimg.com/vi/x/hqdefault.jpg",
      "https://vimeo.com/channels/staffpicks",
      "https://vimeo.com/76979871/../../x",
      "Attachments/video.mp4",
      "",
    ]) expect(parseVideo(address), address).toBeNull();
  });

  test("a player is always at its site, whatever else the address says", () => {
    for (const address of [`https://youtu.be/${ID}?t=1&origin=https://evil.example#x`, "https://vimeo.com/76979871?h=%22%3E%3Cscript%3E&t=9"]) {
      const video = parseVideo(address)!;
      expect(playerUrl(video)).toStartWith(`${PLAYER_ORIGINS[video.site]}/`);
      expect(playerUrl(video) + watchUrl(video)).not.toMatch(/evil|script|%/);
    }
  });
});
