import { chromium, firefox, webkit } from '@playwright/test'

const engine = new Map([
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
]).get(process.env.BROWSER ?? '')
if (!engine) throw new Error('Unknown browser project')
const browser = await engine.launch()
await browser.close()
