# Math Trainer

Endless mental math practice that adapts to you. It works like [Zetamac](https://arithmetic.zetamac.com/): type the right answer and the next question appears. There is no timer. Instead, it tracks how long each answer takes and gives you more of what you're slow at.

## Run it

Open `index.html` in a browser. There is nothing to install or build, and it works offline.

## Practice

Choose your operations and number ranges, then press **Start practicing**. Subtraction and division are the addition and multiplication questions in reverse.

| Key | Action |
|---|---|
| `Enter` on an empty box | Show the answer (counts as a miss) |
| `Esc` | Pause |

It also pauses when you switch windows or stop typing for 45 seconds. A question you pause on isn't counted, unless you had already shown its answer.

## How it picks questions

**Weak types come up more often.** Every question belongs to a type, such as "Multiply by 7, other number 13 and up, two carries". Types where you are slower than your usual pace, or miss more, get more weight.

**Slow and missed questions come back.** A question is flagged if you miss it or take about 1.5 times longer than expected for you (2.5 times while its type is still new). It then returns after about 4, 12 and 40 questions:

1. The first two returns are *similar* questions, so you practice the method instead of memorizing one answer.
2. The last return is the original question. Answer it quickly and it's cleared.

Small multiplication and division facts, like 7 × 8, always return as themselves. A slow or wrong answer starts the cycle over with a longer wait.

Up to 20 questions wait for review at once, and reviews make up around 40% of practice at most.

## Progress

| Tab | Shows |
|---|---|
| Speed | Median time, percent right first try, and speed over time |
| Types | Every question type, slowest first |
| Heatmaps | Median time by times table and by pairs of ones digits |
| Habits | How long answers take, and practice per day |
| Reviews | Questions waiting to come back |
| Data | Export, import or erase your progress |

The speed chart compares each answer with your usual time for that type of question, and leaves out reviews. Without that, getting more hard questions would make you look slower. It only says you got faster or slower when the change is more than twice its standard error.

## Your data

Progress is saved in your browser's local storage and never leaves your device. Clearing the browser's site data erases it, so export a backup now and then. Importing a file replaces your current progress.

The latest 6,000 answers are kept in detail. In an exported file, each entry in `data.log` is:

```
[time, operation, a, b, milliseconds, missed, review, wrong answer]
```

- `time` is in milliseconds since 1970.
- `operation` is `add`, `sub`, `mul` or `div`. For `sub` the question is `(a + b) − a`, and for `div` it is `(a × b) ÷ a`.
- `missed` is 0 or 1. Showing the answer counts as a miss and adds a time penalty.
- `review` is 0 for a normal question, 1 for a review of the original, and 2 for a similar question.
- `wrong answer` is the first wrong answer typed, and is left out if there wasn't one.

## Files

| File | Purpose |
|---|---|
| `index.html`, `style.css` | Page and styling |
| `engine.js` | Question types, choosing questions, reviews, saving and loading |
| `stats.js` | Calculations for the Progress page |
| `progress.js` | Charts and tables |
| `app.js` | Practice screen, settings, theme, export and import |
| `fonts/` | JetBrains Mono and Chivo, with their licenses (SIL Open Font License) |

`engine.js` and `stats.js` don't touch the page, so you can also load them in Node with `require`. The main tuning values, such as `FLAG_AT`, `GAPS` and `MAX_CARDS`, are at the top of `engine.js`.

Made by [Nichola Chen](https://nichola.me).
