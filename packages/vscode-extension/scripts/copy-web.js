#!/usr/bin/env node
const { existsSync, cpSync } = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'src', 'web');
const dest = path.join(__dirname, '..', 'dist', 'web');

if (existsSync(src)) {
  cpSync(src, dest, { recursive: true });
  console.log('Copied web assets to dist/web');
} else {
  console.log('No web assets to copy');
}
