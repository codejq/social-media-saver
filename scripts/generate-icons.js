#!/usr/bin/env node
/**
 * Generates PNG icon files at the four sizes Chrome requires from the
 * source SVGs in src/assets/icons: icon.svg, and icon-small.svg for 16 px, where
 * the arrow in icon.svg would be a blur.
 *
 * Usage:
 *   npm run icons
 *
 * Prerequisites:
 *   npm install --save-dev sharp
 */

const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

const SIZES = [16, 32, 48, 128];
const INPUT_SVG = path.join(__dirname, '../src/assets/icons/icon.svg');
const SMALL_SVG = path.join(__dirname, '../src/assets/icons/icon-small.svg');
const OUTPUT_DIR = path.join(__dirname, '../src/assets/icons');

async function main() {
  if (!fs.existsSync(INPUT_SVG)) {
    console.error(`Source SVG not found: ${INPUT_SVG}`);
    process.exit(1);
  }

  for (const size of SIZES) {
    const outputPath = path.join(OUTPUT_DIR, `icon-${size}.png`);
    await sharp(fs.readFileSync(size <= 16 ? SMALL_SVG : INPUT_SVG), { density: 288 })
      .resize(size, size)
      .png()
      .toFile(outputPath);
    console.log(`  generated icon-${size}.png (${size}x${size})`);
  }

  console.log(`\nAll ${SIZES.length} icons written to src/assets/icons/`);
}

main().catch(err => {
  console.error('Icon generation failed:', err.message);
  process.exit(1);
});
