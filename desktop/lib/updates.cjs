'use strict';
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const semver = require('semver');
const {atomicJSON} = require('./service.cjs');

const REPO = 'xxx-holic/wishtoken-desktop';
const RELEASES = `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const INTERVAL = 6 * 60 * 60 * 1000;
const BUSY = new Set(['checking', 'downloading', 'installing']);

function selectRelease(releases, current) {
  if (!Array.isArray(releases)) throw new Error('invalid_release_list');
  return releases.filter(r => !r.draft && typeof r.tag_name === 'string' && semver.valid(r.tag_name)
    && semver.gt(r.tag_name, current) && Array.isArray(r.assets))
    .sort((a, b) => semver.rcompare(a.tag_name, b.tag_name))[0] || null;
}
function artifactName(version, platform, arch, automatic) {
  if (platform === 'win32' && arch === 'x64') return `WishToken-Desktop-${version}-win-x64.exe`;
  if (platform === 'darwin' && ['arm64','x64'].includes(arch)) return `WishToken-Desktop-${version}-mac-${arch}.zip`;
  if (platform === 'linux' && arch === 'x64') return `WishToken-Desktop-${version}-linux-x64.${automatic ? 'AppImage' : 'tar.gz'}`;
  throw new Error('unsupported_platform');
}
function validateInfo(info, version, name) {
  if (info?.version !== version || !Array.isArray(info.files)) throw new Error('invalid_update_manifest');
  for (const f of info.files) {
    if (typeof f.url !== 'string' || /[\\/:?#\x00-\x20]/.test(f.url) || !f.url.startsWith(`WishToken-Desktop-${version}-`)) throw new Error('invalid_update_manifest');
  }
  const file = info.files.find(f => f.url === name);
  const installSuffix = name.endsWith('.exe') ? '.exe' : name.endsWith('.AppImage') ? '.AppImage' : null;
  if (installSuffix && info.files.some(f => f.url.endsWith(installSuffix) && f.url !== name)) throw new Error('invalid_update_manifest');
  if (!file || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > 1024 * 1024 * 1024
      || typeof file.sha512 !== 'string' || Buffer.from(file.sha512, 'base64').length !== 64
      || Buffer.from(file.sha512, 'base64').toString('base64') !== file.sha512) throw new Error('invalid_update_manifest');
  return file;
}
async function verifyFile(file, info) {
  const stat = await fsp.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== info.size) throw new Error('update_checksum_mismatch');
  const hash = crypto.createHash('sha512');
  for await (const data of fs.createReadStream(file)) hash.update(data);
  if (hash.digest('base64') !== info.sha512) throw new Error('update_checksum_mismatch');
}
function updateError(error) {
  const code = String(error?.code || error?.message || '');
  if (/checksum|sha512|digest/i.test(code)) return '安装包校验失败，未执行安装。请重新下载。';
  if (/invalid_update|invalid_release/i.test(code)) return '更新信息不完整或与安装包不一致，请稍后重新检查。';
  if (/unsupported_platform/.test(code)) return '当前系统或架构暂不支持客户端内更新。';
  if (/429|403|rate_limit/.test(code)) return '更新服务器暂时限制访问，请稍后重试。';
  return '更新未完成，请检查网络或系统权限后重试。当前版本仍可继续使用。';
}

class Updates {
  constructor({home, version, platform = process.platform, arch = process.arch, appImage = process.env.APPIMAGE,
    packaged, updater, fetch, onChange = () => {}, confirmInstall = async () => false,
    beforeInstall = async () => {}, recoverInstall = async () => {}, installUpdate, showDownload = async () => {}, now = Date.now}) {
    Object.assign(this, {home, version, platform, arch, packaged, updater, fetch, onChange, confirmInstall, beforeInstall, recoverInstall, showDownload, now});
    this.installUpdate = installUpdate || (() => this.updater.quitAndInstall(true, true));
    this.automaticInstall = platform === 'win32' || (platform === 'linux' && Boolean(appImage));
    this.prefsFile = path.join(home, 'updates.json');
    try { this.prefs = JSON.parse(fs.readFileSync(this.prefsFile, 'utf8')); } catch { this.prefs = {}; }
    this.state = {phase:'idle', currentVersion:version, version:'', notes:'', percent:0, transferred:0, total:0, bytesPerSecond:0, error:'', lastChecked:this.prefs.lastChecked || 0};
    this.updater.autoDownload = false;
    this.updater.autoInstallOnAppQuit = false;
    this.updater.allowPrerelease = true;
    this.updater.allowDowngrade = false;
    this.updater.disableDifferentialDownload = true;
    this.updater.disableWebInstaller = true;
    this.updater.logger = {info(){}, warn(){}, error(){}, debug(){}};
    this.updater.on('error', error => { this.lastUpdaterError = error; });
    this.updater.on('download-progress', progress => this.progress(progress));
  }
  snapshot() {
    const suppressed = this.prefs.skippedVersion === this.state.version || (this.prefs.snoozedVersion === this.state.version && this.prefs.snoozedUntil > this.now());
    return {...this.state, automatic:this.prefs.automatic !== false, automaticInstall:this.automaticInstall, packaged:this.packaged,
      notify: this.prefs.automatic !== false && !suppressed && ['available','ready'].includes(this.state.phase)};
  }
  emit(patch = {}) { Object.assign(this.state, patch); const state = this.snapshot(); this.onChange(state); return state; }
  save() { atomicJSON(this.prefsFile, this.prefs); }
  settings(value) {
    if (typeof value?.automatic !== 'boolean' || Object.keys(value).some(k => k !== 'automatic')) throw new Error('无效的更新设置');
    this.prefs.automatic = value.automatic; this.save(); return this.emit();
  }
  defer(skip = false) {
    if (!this.state.version) return this.snapshot();
    if (skip) this.prefs.skippedVersion = this.state.version;
    else { this.prefs.snoozedVersion = this.state.version; this.prefs.snoozedUntil = this.now() + 24 * 60 * 60 * 1000; }
    this.save(); return this.emit();
  }
  start() {
    if (!this.packaged) return;
    const tick = () => { if (this.prefs.automatic !== false && this.now() - this.state.lastChecked >= INTERVAL) void this.check(false); };
    this.initialTimer = setTimeout(tick, 15000); this.initialTimer.unref?.();
    this.timer = setInterval(tick, INTERVAL); this.timer.unref?.();
  }
  stop() { clearTimeout(this.initialTimer); clearInterval(this.timer); this.checkResult?.cancellationToken?.cancel(); }
  async check(manual = true) {
    if (BUSY.has(this.state.phase) || this.state.phase === 'ready') return this.snapshot();
    if (!this.packaged) return this.emit({phase:'error', error:'源码运行不检查更新，请使用已安装的客户端。'});
    this.emit({phase:'checking', error:'', version:'', notes:'', percent:0});
    this.release = null; this.fileInfo = null; this.downloadedFile = null; this.checkResult = null;
    try {
      const response = await this.fetch(RELEASES, {headers:{Accept:'application/vnd.github+json'}, credentials:'omit', redirect:'error', signal:AbortSignal.timeout(20000)});
      if (!response.ok) throw new Error(`release_http_${response.status}`);
      const release = selectRelease(await response.json(), this.version);
      this.prefs.lastChecked = this.now(); this.save(); this.state.lastChecked = this.prefs.lastChecked;
      if (!release) return this.emit({phase:'current'});
      const version = semver.clean(release.tag_name), name = artifactName(version, this.platform, this.arch, this.automaticInstall);
      const base = `https://github.com/${REPO}/releases/download/${encodeURIComponent(release.tag_name)}/`;
      const asset = release.assets.find(a => a.name === name);
      if (!asset || asset.browser_download_url !== base + name) throw new Error('invalid_update_asset');
      this.updater.setFeedURL({provider:'generic', url:base, useMultipleRangeRequest:false, channel:'latest'});
      this.updater.allowDowngrade = false;
      const result = await this.updater.checkForUpdates();
      const info = validateInfo(result?.updateInfo, version, name);
      if (!result.isUpdateAvailable || asset.size !== info.size) throw new Error('invalid_update_manifest');
      this.release = release; this.fileInfo = info; this.checkResult = result; this.base = base;
      if (manual) { this.prefs.skippedVersion = ''; this.prefs.snoozedUntil = 0; this.save(); }
      return this.emit({phase:'available', version, total:info.size, notes:typeof release.body === 'string' ? release.body.slice(0, 12000) : ''});
    } catch (error) { return this.emit({phase:'error', error:updateError(error)}); }
  }
  progress(value) {
    if (this.state.phase !== 'downloading') return;
    this.emit({percent:Math.min(100, Math.max(0, Number(value.percent) || 0)), transferred:Math.max(0, Number(value.transferred) || 0), bytesPerSecond:Math.max(0, Number(value.bytesPerSecond) || 0)});
  }
  async download() {
    if (BUSY.has(this.state.phase) || this.state.phase === 'ready') return this.snapshot();
    if (!this.checkResult || this.checkResult.cancellationToken.cancelled) {
      await this.check(true);
      if (this.state.phase !== 'available') return this.snapshot();
    }
    this.emit({phase:'downloading', error:'', percent:0, transferred:0});
    const token = this.checkResult.cancellationToken;
    try {
      let file;
      if (this.automaticInstall) {
        const files = await this.updater.downloadUpdate(token);
        file = files?.[0];
      } else {
        const directory = path.join(this.home, 'updates', this.state.version);
        await fsp.mkdir(directory, {recursive:true, mode:0o700});
        file = path.join(directory, this.fileInfo.url);
        await this.updater.httpExecutor.download(new URL(this.base + this.fileInfo.url), file, {sha512:this.fileInfo.sha512, cancellationToken:token, onProgress:value => this.progress(value)});
      }
      if (token.cancelled) throw new Error('cancelled');
      if (typeof file !== 'string' || !path.isAbsolute(file)) throw new Error('invalid_update_file');
      await verifyFile(file, this.fileInfo);
      if (token.cancelled) throw new Error('cancelled');
      this.downloadedFile = file;
      return this.emit({phase:'ready', percent:100, transferred:this.fileInfo.size, error:''});
    } catch (error) {
      return this.emit({phase:token.cancelled ? 'available' : 'error', error:token.cancelled ? '已取消下载，可稍后继续。' : updateError(error), percent:0});
    }
  }
  cancel() { if (this.state.phase === 'downloading') this.checkResult?.cancellationToken?.cancel(); return this.snapshot(); }
  async install() {
    if (this.state.phase !== 'ready' || this.installing) throw new Error('请先完成更新下载');
    this.installing = true;
    try {
      await verifyFile(this.downloadedFile, this.fileInfo);
      if (!this.automaticInstall) { await this.showDownload(this.downloadedFile); return this.snapshot(); }
      if (!(await this.confirmInstall(this.state.version))) return this.snapshot();
      // Recheck after the dialog so an altered cached installer is never run.
      await verifyFile(this.downloadedFile, this.fileInfo);
      this.emit({phase:'installing', error:''});
      await this.beforeInstall();
      this.lastUpdaterError = null;
      await this.installUpdate(this.downloadedFile);
      if (this.lastUpdaterError) throw this.lastUpdaterError;
      return this.snapshot();
    } catch (error) {
      await this.recoverInstall();
      return this.emit({phase:'error', error:updateError(error)});
    } finally { this.installing = false; }
  }
}
module.exports = {Updates, selectRelease, artifactName, validateInfo, verifyFile, RELEASES};
