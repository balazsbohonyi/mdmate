import { Channel, convertFileSrc, invoke } from '@tauri-apps/api/core'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { decodeFrame, encodeFrame, openedFromFrame } from './frame'
import type {
  DiskChange,
  HeldDocument,
  Host,
  NewUntitled,
  PerfConfig,
  PerfHost,
  SavedAs,
  SavedFile,
} from './host'
import { parseHeadingRenamePlan, parseHeadingRenameReport } from './headingRename'
import { parseFollowedLink, parseLinkInfo, parseLinkProblem } from './links'
import { parseFileBranch, parseGitReport } from './git'
import { parseIndexStatus } from './indexStatus'
import { parseQuickOpenAnswer } from './quickOpen'
import { parseReferencesFound } from './references'
import { parseLinksOnRename, parseRewriteDone, parseRewritePlanned } from './rewrite'
import { parseOutlineAnswer, parseWorkspaceHeadingsAnswer } from './outline'
import { parseSearchBatch, parseSearchSummary } from './search'
import { parseThemeEntries } from './themes'
import { parseWindowGeometry } from './windowGeometry'
import {
  parseClashes,
  parseCopyReport,
  parseDeleteProgress,
  parseDeleteReport,
  parseDroppedItems,
  parseLaunchedItems,
  parseFileKind,
  parseImageInfo,
  parseMoved,
  parsePaths,
  parseDroppedImage,
  parseSavedImage,
  parseTreeEntries,
  toCssPosition,
  type DeleteProgress,
  type FileDragEvent,
} from './workspace'

/** The channel Rust sends the steps of a delete on. */
function deleteChannel(onProgress: (progress: DeleteProgress) => void): Channel<unknown> {
  const channel = new Channel<unknown>()
  channel.onmessage = (value) => {
    try {
      onProgress(parseDeleteProgress(value))
    } catch (error) {
      // A step that does not parse is dropped; the next one replaces it.
      console.error('Bad delete progress', error)
    }
  }
  return channel
}

/** The Rust commands behind this exist only in `--features perf` builds. */
const perfBridge: PerfHost = {
  async config() {
    return invoke<PerfConfig>('perf_config')
  },
  async report(json) {
    await invoke('perf_report', { json })
  },
  async ready(json) {
    await invoke('perf_ready', { json })
  },
  async grantFile(path) {
    await invoke('perf_grant_file', { path })
  },
  async grantRoot(path) {
    await invoke('perf_grant_root', { path })
  },
  async indexIdle() {
    return invoke<{ files: number; waitedMs: number }>('perf_index_idle')
  },
  async indexState() {
    return invoke<{ files: number; indexing: boolean; walks: number; walkingMs: number }>(
      'perf_index_state',
    )
  },
  async indexReconcile(path) {
    await invoke('perf_index_reconcile', { path })
  },
  async indexFlush() {
    await invoke('perf_index_flush')
  },
  assetUrl(path) {
    return convertFileSrc(path)
  },
  async allowAssetDirectory(path) {
    await invoke('perf_allow_directory', { path })
  },
  async toggleMaximize() {
    await invoke('perf_toggle_maximize')
  },
  async startDragging() {
    await invoke('perf_start_dragging')
  },
  async onDragDrop(handler) {
    return getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload
      if (payload.type === 'leave') handler({ type: 'leave' })
      else if (payload.type === 'over') handler({ type: 'over', position: payload.position })
      else {
        handler({
          type: payload.type,
          position: payload.position,
          paths: payload.paths,
        })
      }
    })
  },
}

export const tauriHost: Host = {
  kind: 'tauri',
  async platformName() {
    return invoke<string>('platform_name')
  },
  async showWindow() {
    await getCurrentWindow().show()
  },
  async windowGeometry() {
    return parseWindowGeometry(await invoke<unknown>('window_geometry'))
  },
  async restoreWindow(geometry) {
    await invoke('window_restore', { geometry })
  },
  async setZoom(percent) {
    await getCurrentWebview().setZoom(percent / 100)
  },
  windowControls: {
    async onGeometryChange(handler) {
      const current = getCurrentWindow()
      const stops = await Promise.all([current.onResized(handler), current.onMoved(handler)])
      return () => {
        for (const stop of stops) stop()
      }
    },
    async minimize() {
      await getCurrentWindow().minimize()
    },
    async toggleMaximize() {
      await getCurrentWindow().toggleMaximize()
    },
    async close() {
      await getCurrentWindow().close()
    },
    isMaximized() {
      return getCurrentWindow().isMaximized()
    },
    async setFullscreen(fullscreen) {
      await getCurrentWindow().setFullscreen(fullscreen)
    },
    isFullscreen() {
      return getCurrentWindow().isFullscreen()
    },
    onMaximizedChange(handler) {
      const current = getCurrentWindow()
      // Maximizing and restoring both resize the window, and `isMaximized` tells them apart.
      return current.onResized(() => {
        current.isMaximized().then(handler, (error: unknown) => {
          console.error('Could not read the window state', error)
        })
      })
    },
  },
  assetUrl(path) {
    return convertFileSrc(path)
  },
  async describeLink(id, href) {
    return parseLinkInfo(await invoke<unknown>('describe_link', { id, href }))
  },
  async followLink(id, href, confirmed) {
    return parseFollowedLink(await invoke<unknown>('follow_link', { id, href, confirmed }))
  },
  async checkLinks(id, hrefs) {
    const answer = await invoke<unknown>('check_links', { id, hrefs })
    if (!Array.isArray(answer) || answer.length !== hrefs.length)
      throw new Error('bad check_links reply')
    return answer.map((missing) => missing === true)
  },
  async checkLinkProblems(id, hrefs, buffers) {
    const answer = await invoke<unknown>('check_link_problems', { id, hrefs, buffers })
    if (!Array.isArray(answer) || answer.length !== hrefs.length)
      throw new Error('bad check_link_problems reply')
    return answer.map(parseLinkProblem)
  },
  async canCreateMissingLink(id, href) {
    const answer = await invoke<unknown>('can_create_missing_link', { id, href })
    if (answer !== null && typeof answer !== 'string')
      throw new Error('bad can_create_missing_link reply')
    return answer
  },
  async createMissingLink(id, href) {
    const answer = await invoke<unknown>('create_missing_link', { id, href })
    if (typeof answer !== 'string') throw new Error('bad create_missing_link reply')
    return answer
  },
  async openFolder() {
    return invoke<string | null>('open_folder')
  },
  async loadWorkspace() {
    return parsePaths(await invoke<unknown>('workspace_load'))
  },
  async removeRoot(path) {
    await invoke('remove_root', { path })
  },
  async listDir(path) {
    return parseTreeEntries(await invoke<unknown>('list_dir', { path }))
  },
  async watchTree(onChange) {
    const channel = new Channel<string>()
    channel.onmessage = onChange
    await invoke('watch_tree', { onEvent: channel })
    // Rust keeps one channel, and subscribing again replaces it, so stopping only mutes this one.
    return () => {
      channel.onmessage = () => undefined
    }
  },
  async watchFolders(paths) {
    await invoke('watch_folders', { paths })
  },
  async watchIndex(onStatus) {
    const channel = new Channel<unknown>()
    channel.onmessage = (value) => {
      try {
        onStatus(parseIndexStatus(value))
      } catch (error) {
        // A status that does not parse is dropped; the next one replaces it.
        console.error('Bad index status', error)
      }
    }
    await invoke('watch_index', { onStatus: channel })
    // Rust keeps one channel, and subscribing again replaces it, so stopping only mutes this one.
    return () => {
      channel.onmessage = () => undefined
    }
  },
  onFileDrag(handler) {
    return getCurrentWebview().onDragDropEvent((event) => {
      const payload = event.payload
      if (payload.type === 'leave') {
        handler({ type: 'leave' })
        return
      }
      // Positions arrive in physical pixels; the page works in CSS pixels.
      const position = toCssPosition(payload.position, window.devicePixelRatio)
      const drag: FileDragEvent =
        payload.type === 'drop'
          ? { type: 'drop', position, paths: payload.paths }
          : { type: payload.type, position }
      handler(drag)
    })
  },
  async describeDrop(paths) {
    return parseDroppedItems(await invoke<unknown>('drop_describe', { paths }))
  },
  async openDropped(paths) {
    return parseDroppedItems(await invoke<unknown>('drop_open', { paths }))
  },
  async fileKind(path) {
    return parseFileKind(await invoke<unknown>('file_kind', { path }))
  },
  async imageInfo(path) {
    return parseImageInfo(await invoke<unknown>('image_info', { path }))
  },
  async imageClosed(path) {
    await invoke('image_closed', { path })
  },
  async dropImage(id, path, stamp) {
    return parseDroppedImage(await invoke<unknown>('image_drop', { id, path, stamp }))
  },
  async linkImage(id, path, stamp) {
    return parseDroppedImage(await invoke<unknown>('image_link', { id, path, stamp }))
  },
  async savePastedImage(id, bytes, stamp) {
    // The body is the picture's bytes; the id and the stamp are plain ASCII in headers.
    return parseSavedImage(
      await invoke<unknown>('image_paste', new Uint8Array(bytes), {
        headers: { 'x-document-id': String(id), 'x-image-stamp': stamp },
      }),
    )
  },
  async takeLaunches() {
    return parseLaunchedItems(await invoke<unknown>('launch_take'))
  },
  async watchLaunches(onLaunch) {
    const channel = new Channel<null>()
    channel.onmessage = onLaunch
    await invoke('watch_launches', { onLaunch: channel })
  },
  async addDroppedRoot(path) {
    return invoke<string>('add_dropped_root', { path })
  },
  async createFile(parent, name) {
    return invoke<string>('create_file', { parent, name })
  },
  async createFolder(parent, name) {
    return invoke<string>('create_folder', { parent, name })
  },
  async renameEntry(path, newName) {
    return parseMoved(await invoke<unknown>('rename_entry', { path, newName }))
  },
  async moveEntry(path, into) {
    return parseMoved(await invoke<unknown>('move_entry', { path, into }))
  },
  async rewriteCheck(path, change) {
    return (await invoke<boolean>('rewrite_check', { path, change })) === true
  },
  async linksOnRenameOverride() {
    return parseLinksOnRename(await invoke<unknown>('links_on_rename_override'))
  },
  async settingsRead() {
    const text = await invoke<unknown>('settings_read')
    return typeof text === 'string' ? text : null
  },
  async settingsWrite(text) {
    await invoke('settings_write', { text })
  },
  async watchSettings(onChange) {
    const channel = new Channel<null>()
    channel.onmessage = onChange
    await invoke('watch_settings', { onChange: channel })
    // Rust keeps one channel, and subscribing again replaces it, so stopping only mutes this one.
    return () => {
      channel.onmessage = () => undefined
    }
  },
  async settingsFile() {
    return invoke<string>('settings_file')
  },
  async settingsApply(values) {
    await invoke('settings_apply', { applied: values })
  },
  async keybindingsRead() {
    const text = await invoke<unknown>('keybindings_read')
    return typeof text === 'string' ? text : null
  },
  async keybindingsWrite(text) {
    await invoke('keybindings_write', { text })
  },
  async watchKeybindings(onChange) {
    const channel = new Channel<null>()
    channel.onmessage = onChange
    await invoke('watch_keybindings', { onChange: channel })
    return () => {
      channel.onmessage = () => undefined
    }
  },
  async keybindingsFile() {
    return invoke<string>('keybindings_file')
  },
  async themesRead() {
    return parseThemeEntries(await invoke<unknown>('themes_read'))
  },
  async themeRead(name) {
    const text = await invoke<unknown>('theme_read', { name })
    return typeof text === 'string' ? text : null
  },
  async themeWrite(name, text, create) {
    await invoke('theme_write', { name, text, create })
  },
  async themeRename(from, to) {
    await invoke('theme_rename', { from, to })
  },
  async themeDelete(name) {
    await invoke('theme_delete', { name })
  },
  async watchThemes(onChange) {
    const channel = new Channel<null>()
    channel.onmessage = onChange
    await invoke('watch_themes', { onChange: channel })
    return () => {
      channel.onmessage = () => undefined
    }
  },
  async themesFolderOpen() {
    await invoke('themes_folder_open')
  },
  async fontPresetsRead() {
    return parseThemeEntries(await invoke<unknown>('font_presets_read'))
  },
  async fontPresetRead(name) {
    const text = await invoke<unknown>('font_preset_read', { name })
    return typeof text === 'string' ? text : null
  },
  async fontPresetWrite(name, text, create) {
    await invoke('font_preset_write', { name, text, create })
  },
  async fontPresetRename(from, to) {
    await invoke('font_preset_rename', { from, to })
  },
  async fontPresetDelete(name) {
    await invoke('font_preset_delete', { name })
  },
  async watchFontPresets(onChange) {
    const channel = new Channel<null>()
    channel.onmessage = onChange
    await invoke('watch_font_presets', { onChange: channel })
    return () => {
      channel.onmessage = () => undefined
    }
  },
  async fontPresetsFolderOpen() {
    await invoke('font_presets_folder_open')
  },
  async devtoolsOpen() {
    await invoke('devtools_open')
  },
  async devtoolsClose() {
    await invoke('devtools_close')
  },
  async devtoolsShown() {
    return invoke<boolean>('devtools_shown')
  },
  async rewritePlan(path, change, buffers, onProgress) {
    const channel = new Channel<number>()
    channel.onmessage = onProgress
    return parseRewritePlanned(
      await invoke<unknown>('rewrite_plan', { path, change, buffers, onProgress: channel }),
    )
  },
  async rewriteMove(token, buffers) {
    return parseRewriteDone(await invoke<unknown>('rewrite_move', { token, buffers }))
  },
  async rewriteCancel() {
    await invoke('rewrite_cancel')
  },
  async rewriteDiscard(token) {
    await invoke('rewrite_discard', { token })
  },
  async quickOpenQuery(query, limit) {
    return parseQuickOpenAnswer(await invoke<unknown>('quick_open_query', { query, limit }))
  },
  async deleteEntries(paths, onProgress) {
    return parseDeleteReport(
      await invoke<unknown>('delete_entries', { paths, onProgress: deleteChannel(onProgress) }),
    )
  },
  async deletePermanently(paths, onProgress) {
    return parseDeleteReport(
      await invoke<unknown>('delete_permanently', { paths, onProgress: deleteChannel(onProgress) }),
    )
  },
  async deleteCancel() {
    await invoke('delete_cancel')
  },
  async revealEntry(path) {
    await invoke('reveal_entry', { path })
  },
  async listFontFamilies() {
    return invoke<string[]>('list_font_families')
  },
  async gitStatus(root, folders) {
    return parseGitReport(await invoke<unknown>('git_status', { root, folders }))
  },
  async gitBranch(id, known) {
    return parseFileBranch(await invoke<unknown>('git_branch', { id, known }))
  },
  async dragOut(paths) {
    return invoke<boolean>('drag_out', { paths })
  },
  async showFolder(path) {
    await invoke('show_folder', { path })
  },
  async findReferences(path, buffers) {
    return parseReferencesFound(await invoke<unknown>('find_references', { path, buffers }))
  },
  async planHeadingRename(id, line, buffers) {
    return parseHeadingRenamePlan(
      await invoke<unknown>('plan_heading_rename', { id, line, buffers }),
    )
  },
  async applyHeadingRename(id, line, afterActiveText, buffers) {
    return parseHeadingRenameReport(
      await invoke<unknown>('apply_heading_rename', {
        id,
        line,
        afterActiveText,
        buffers,
      }),
    )
  },
  async searchFolders(request, buffers, onBatch) {
    const channel = new Channel<unknown>()
    channel.onmessage = (value) => {
      onBatch(parseSearchBatch(value))
    }
    return parseSearchSummary(
      await invoke<unknown>('search_folders', { request, buffers, onBatch: channel }),
    )
  },
  async searchCancel() {
    await invoke('search_cancel')
  },
  async outlineScan(request) {
    return parseOutlineAnswer(await invoke<unknown>('outline_scan', { request }))
  },
  async workspaceHeadingsQuery(query, buffers, limit) {
    return parseWorkspaceHeadingsAnswer(
      await invoke<unknown>('workspace_headings_query', { query, buffers, limit }),
    )
  },
  async writeClipboard(text) {
    await navigator.clipboard.writeText(text)
  },
  async readClipboardText() {
    return await invoke<string | null>('clipboard_read_text')
  },
  async openConfigFolder() {
    await invoke('config_folder_open')
  },
  async appVersion() {
    return await invoke<string>('app_version')
  },
  async openProjectPage() {
    await invoke('open_project_page')
  },
  async openReleaseNotes() {
    await invoke('open_release_notes')
  },
  async openLicenseLink(url) {
    await invoke('open_license_link', { url })
  },
  async copyClashes(into, paths) {
    return parseClashes(await invoke<unknown>('copy_clashes', { into, paths }))
  },
  async copyDropped(into, paths, answers) {
    return parseCopyReport(await invoke<unknown>('copy_dropped', { into, paths, answers }))
  },
  async readFile(path) {
    return invoke<ArrayBuffer>('read_file', { path })
  },
  async pickFiles() {
    return invoke<string[]>('pick_files')
  },
  async pickExecutable() {
    return invoke<string | null>('pick_executable')
  },
  async openFile(path, remember) {
    return openedFromFrame(
      decodeFrame(await invoke<ArrayBuffer>('open_file', { path, remember: remember === true })),
    )
  },
  async heldDocument(path) {
    return invoke<HeldDocument | null>('held_document', { path })
  },
  async newUntitled(number) {
    return invoke<NewUntitled>('document_new_untitled', { number })
  },
  async sweepDrafts(keep) {
    return invoke<number>('drafts_sweep', { keep })
  },
  async saveAs(id, text, endings, hint) {
    // The name and folder travel in the frame's header, which is UTF-8 JSON, so a name with
    // accents survives; an HTTP header would not carry it.
    const header =
      hint.folder === null ? { name: hint.name } : { name: hint.name, folder: hint.folder }
    return invoke<SavedAs | null>('document_save_as', encodeFrame(header, endings, text), {
      headers: { 'x-document-id': String(id) },
    })
  },
  async documentExists(id) {
    return invoke<boolean>('document_exists', { id })
  },
  async recentList() {
    const lists = await invoke<{ files?: unknown; folders?: unknown }>('recent_list')
    return { files: parsePaths(lists.files), folders: parsePaths(lists.folders) }
  },
  async recentClear() {
    await invoke('recent_clear')
  },
  async recentOpenFile(path) {
    return invoke<string>('recent_open_file', { path })
  },
  async recentOpenFolder(path) {
    return invoke<string>('recent_open_folder', { path })
  },
  async saveFile(id, text, endings) {
    // The body is the frame; the id is a plain number, so the header stays ASCII.
    return invoke<SavedFile>('save_file', encodeFrame({}, endings, text), {
      headers: { 'x-document-id': String(id) },
    })
  },
  async closeDocument(id) {
    await invoke('close_document', { id })
  },
  async reloadDocument(id) {
    return openedFromFrame(decodeFrame(await invoke<ArrayBuffer>('reload_document', { id })))
  },
  async keepOverDisk(id) {
    return invoke<string>('keep_over_disk', { id })
  },
  async loadSession() {
    return invoke<string | null>('session_load')
  },
  async writeSession(json) {
    await invoke('session_write', new TextEncoder().encode(json))
  },
  async recoverBuffer(name, text, untitled) {
    return invoke<string>('session_recover', { name, text, untitled })
  },
  async watchClose(onClose) {
    const channel = new Channel<null>()
    channel.onmessage = onClose
    await invoke('watch_close', { onClose: channel })
  },
  async quitApp() {
    await invoke('quit_app')
  },
  async watchChanges(onChange) {
    const channel = new Channel<DiskChange>()
    channel.onmessage = onChange
    await invoke('watch_changes', { onEvent: channel })
    // Rust keeps one channel, and subscribing again replaces it, so stopping only mutes this one.
    return () => {
      channel.onmessage = () => undefined
    }
  },
  // Only `pnpm perf` sets the flag. A normal build drops the bridge and its command names.
  ...(import.meta.env.VITE_FLITMARK_PERF ? { perf: perfBridge } : {}),
}
