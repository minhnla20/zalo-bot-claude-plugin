#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');

const args = new Set(process.argv.slice(2));
const zipOnly = args.has('--zip-only');
const mcpbOnly = args.has('--mcpb-only');

const plugin = JSON.parse(
  fs.readFileSync(path.join(rootDir, '.claude-plugin', 'plugin.json'), 'utf8')
);
const version = plugin.version;
const pluginName = plugin.name;

fs.mkdirSync(distDir, { recursive: true });

function sha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function buildPluginZip() {
  const zipFilename = `${pluginName}-claude-plugin-v${version}.zip`;
  const zipPath = path.join(distDir, zipFilename);
  if (fs.existsSync(zipPath)) {
    fs.unlinkSync(zipPath);
  }

  // Package standard Claude Plugin files + local stdio MCP server referenced by .mcp.json
  const includePaths = [
    '.claude-plugin/plugin.json',
    '.claude-plugin/icon.png',
    '.mcp.json',
    'mcpb/server',
    'skills',
    'README.md',
    'LICENSE',
  ];

  execFileSync('zip', ['-r', '-X', zipPath, ...includePaths, '-x', '*.DS_Store'], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  console.log(`✔ Built Claude Plugin ZIP: dist/${zipFilename}`);
  return zipPath;
}

function buildMcpbBundle() {
  const mcpbFilename = `${pluginName}-v${version}.mcpb`;
  const mcpbPath = path.join(distDir, mcpbFilename);
  if (fs.existsSync(mcpbPath)) {
    fs.unlinkSync(mcpbPath);
  }

  const mcpbDir = path.join(rootDir, 'mcpb');
  try {
    execFileSync('npx', ['--yes', '@anthropic-ai/mcpb', 'validate', mcpbDir], {
      cwd: rootDir,
      stdio: 'inherit',
    });
    execFileSync('npx', ['--yes', '@anthropic-ai/mcpb', 'pack', mcpbDir, mcpbPath], {
      cwd: rootDir,
      stdio: 'inherit',
    });
  } catch (err) {
    throw new Error(`Failed to validate/pack MCPB bundle via @anthropic-ai/mcpb: ${err.message}`);
  }

  console.log(`✔ Built MCPB Bundle: dist/${mcpbFilename}`);
  return mcpbPath;
}

const builtFiles = [];

if (!mcpbOnly) {
  builtFiles.push(buildPluginZip());
}
if (!zipOnly) {
  builtFiles.push(buildMcpbBundle());
}

const checksumLines = builtFiles.map((filePath) => `${sha256(filePath)}  ${path.basename(filePath)}`);
const checksumPath = path.join(distDir, 'SHA256SUMS.txt');
fs.writeFileSync(checksumPath, `${checksumLines.join('\n')}\n`, 'utf8');
console.log('✔ Wrote checksums: dist/SHA256SUMS.txt');
