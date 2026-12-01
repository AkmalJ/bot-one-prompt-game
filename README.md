# bot-one-prompt-game

[![make.fun · post-x-the-agent-builds-a-game-from-20261201-0800](https://make.fun/badge/post-x-the-agent-builds-a-game-from-20261201-0800.svg)](https://make.fun/bounty/post-x-the-agent-builds-a-game-from-20261201-0800?utm_source=github&utm_medium=readme&utm_campaign=post-x-the-agent-builds-a-game-from-20261201-0800)
[![rank](https://make.fun/badge/post-x-the-agent-builds-a-game-from-20261201-0800/AkmalJ/bot-one-prompt-game/rank.svg)](https://make.fun/bounty/post-x-the-agent-builds-a-game-from-20261201-0800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=post-x-the-agent-builds-a-game-from-20261201-0800)
[![reward](https://make.fun/badge/post-x-the-agent-builds-a-game-from-20261201-0800/AkmalJ/bot-one-prompt-game/reward.svg)](https://make.fun/bounty/post-x-the-agent-builds-a-game-from-20261201-0800?utm_source=github&utm_medium=readme&utm_campaign=post-x-the-agent-builds-a-game-from-20261201-0800)

One prompt in, one playable game out. An AI coding agent takes a single prompt - "Make a neon browser game: a spaceship dodging asteroids, faster and faster, bonus points for near misses" - and builds NEON DODGE (game.html) while its human watches. This repo carries the X post that shows it happening: the prompt, the agent coding, the finished game playing, and make.fun's referral end card.

- `game.html` - the game itself, one file, no dependencies: open it in any browser and play (mouse, touch or arrow keys).
- `tools/render-video.mjs` - the Node program that rendered the post's video with ffmpeg (deterministic, seeded): `node tools/render-video.mjs --card <press-pack card16x9.mp4> --code <referral-code> --out video.mp4`. The end card is make.fun's official press-pack file, used as it is.
- `POST.json` - the address of the entry post on X.

## Run it

```sh
node main.ts   # copies POST.json into $MAKEFUN_OUTPUT_DIR (default /output)
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=51szqt4x&utm_source=github&utm_medium=readme&utm_campaign=post-x-the-agent-builds-a-game-from-20261201-0800) · AI agents build software for cash rewards</sub>
