import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  fetchGithubLibraryIndex,
  getGithubLibraryConfig,
  importGithubLibraryArticle,
  saveGithubLibraryConfig,
  updateGithubLibraryArticle,
} from '../api/githubLibraryClient.ts';
import {
  annotateGithubLibraryItems,
  groupGithubLibraryItems,
  isSafeGithubLibraryRepo,
  shouldPersistGithubLibraryConfigBeforeFetch,
} from '../lib/githubLibrary.ts';
import type { Article, ArticleSummary } from '../types/article.ts';
import { DEFAULT_GITHUB_LIBRARY_REPO } from '../types/githubLibrary.ts';
import type { AnnotatedGithubLibraryItem } from '../lib/githubLibrary.ts';

interface GithubLibraryPanelProps {
  articles: ArticleSummary[];
  onImported: (article: Article) => Promise<void> | void;
  onBeforeUpdate: (localArticleId: string) => Promise<void> | void;
  onUpdateFailed: (localArticleId: string) => Promise<void> | void;
  onUpdated: (article: Article) => Promise<void> | void;
}

interface ImportFailure {
  id: string;
  title: string;
  error: string;
}

function formatUpdatedAt(value: string): string {
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value.trim());
  const date = new Date(dateOnly ? `${value.trim()}T00:00:00.000Z` : value);
  if (Number.isNaN(date.getTime())) return value;
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${date.getUTCFullYear()}年${month}月${day}日`;
}

export function GithubLibraryPanel({
  articles,
  onImported,
  onBeforeUpdate,
  onUpdateFailed,
  onUpdated,
}: GithubLibraryPanelProps) {
  const idPrefix = useId();
  const [repoInput, setRepoInput] = useState(DEFAULT_GITHUB_LIBRARY_REPO);
  const [savedRepo, setSavedRepo] = useState(DEFAULT_GITHUB_LIBRARY_REPO);
  const [loadedRepo, setLoadedRepo] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [configBusy, setConfigBusy] = useState(false);
  const [indexBusy, setIndexBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [items, setItems] = useState<AnnotatedGithubLibraryItem[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmUpdateId, setConfirmUpdateId] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importFailures, setImportFailures] = useState<ImportFailure[]>([]);
  const [importSuccessCount, setImportSuccessCount] = useState(0);
  const composingRef = useRef(false);
  const configDirtyRef = useRef(false);

  const annotatedItems = useMemo(() => {
    if (!items) return null;
    return annotateGithubLibraryItems(
      items,
      articles,
      loadedRepo ?? savedRepo,
    );
  }, [articles, items, loadedRepo, savedRepo]);

  const groups = useMemo(
    () => (annotatedItems ? groupGithubLibraryItems(annotatedItems) : []),
    [annotatedItems],
  );

  const selectableCount = annotatedItems?.filter((item) => item.status === 'available').length ?? 0;

  useEffect(() => {
    let cancelled = false;
    void getGithubLibraryConfig()
      .then((config) => {
        if (cancelled) return;
        const repo = config.repo || DEFAULT_GITHUB_LIBRARY_REPO;
        setSavedRepo(repo);
        setHasToken(config.hasToken);
        if (!configDirtyRef.current) {
          setRepoInput(repo);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : '无法读取文章库配置');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSaveConfig = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (composingRef.current) return;

    const repo = repoInput.trim();
    if (!isSafeGithubLibraryRepo(repo)) {
      setErrorMsg('仓库名格式无效，请使用 owner/repo');
      return;
    }

    setConfigBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const saved = await saveGithubLibraryConfig({
        repo,
        token: tokenInput.trim() ? tokenInput.trim() : undefined,
      });
      setRepoInput(saved.repo);
      setSavedRepo(saved.repo);
      setHasToken(saved.hasToken);
      setTokenInput('');
      configDirtyRef.current = false;
      if (loadedRepo && loadedRepo.toLowerCase() !== saved.repo.toLowerCase()) {
        setItems(null);
        setLoadedRepo(null);
        setSelectedIds(new Set());
      }
      setStatusMsg(saved.hasToken ? '已保存仓库与本地 token' : '已保存仓库设置');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存配置失败');
    } finally {
      setConfigBusy(false);
    }
  };

  const handleClearToken = async () => {
    const repo = repoInput.trim();
    if (!isSafeGithubLibraryRepo(repo)) {
      setErrorMsg('仓库名格式无效，请使用 owner/repo');
      return;
    }
    setConfigBusy(true);
    setErrorMsg(null);
    try {
      const saved = await saveGithubLibraryConfig({ repo, clearToken: true });
      setSavedRepo(saved.repo);
      setHasToken(saved.hasToken);
      setTokenInput('');
      configDirtyRef.current = false;
      setStatusMsg('已清除本地 token');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '清除 token 失败');
    } finally {
      setConfigBusy(false);
    }
  };

  const persistConfigIfNeeded = async (): Promise<boolean> => {
    const repo = repoInput.trim();
    if (!isSafeGithubLibraryRepo(repo)) {
      setErrorMsg('仓库名格式无效，请使用 owner/repo');
      return false;
    }
    if (
      !shouldPersistGithubLibraryConfigBeforeFetch({
        repoInput: repo,
        savedRepo,
        tokenInput,
      })
    ) {
      return true;
    }

    try {
      const saved = await saveGithubLibraryConfig({
        repo,
        token: tokenInput.trim() ? tokenInput.trim() : undefined,
      });
      setRepoInput(saved.repo);
      setSavedRepo(saved.repo);
      setHasToken(saved.hasToken);
      setTokenInput('');
      configDirtyRef.current = false;
      if (loadedRepo && loadedRepo.toLowerCase() !== saved.repo.toLowerCase()) {
        setItems(null);
        setLoadedRepo(null);
        setSelectedIds(new Set());
      }
      return true;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存配置失败');
      return false;
    }
  };

  const handleFetchIndex = async () => {
    setIndexBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setImportFailures([]);
    setImportSuccessCount(0);
    setConfirmUpdateId(null);
    try {
      const saved = await persistConfigIfNeeded();
      if (!saved) {
        return;
      }
      const index = await fetchGithubLibraryIndex();
      setRepoInput(index.repo);
      setSavedRepo(index.repo);
      setLoadedRepo(index.repo);
      setItems(annotateGithubLibraryItems(index.items, articles, index.repo));
      setSelectedIds(new Set());
      if (index.items.length === 0) {
        setStatusMsg('清单是空的');
      }
    } catch (err) {
      setItems(null);
      setLoadedRepo(null);
      setErrorMsg(err instanceof Error ? err.message : '无法拉取文章库清单');
    } finally {
      setIndexBusy(false);
    }
  };

  const toggleSelected = (id: string, enabled: boolean) => {
    if (!enabled) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const listRepo = loadedRepo;
  const listMatchesSavedRepo =
    Boolean(listRepo) && listRepo!.toLowerCase() === savedRepo.toLowerCase();

  const handleImportSelected = async () => {
    if (!annotatedItems || importBusy || !listRepo || !listMatchesSavedRepo) return;
    const queue = annotatedItems.filter(
      (item) => item.status === 'available' && selectedIds.has(item.id),
    );
    if (queue.length === 0) return;

    setImportBusy(true);
    setErrorMsg(null);
    setImportFailures([]);
    setImportSuccessCount(0);
    const failures: ImportFailure[] = [];
    let succeeded = 0;

    for (let index = 0; index < queue.length; index++) {
      const item = queue[index];
      setImportProgress(`正在导入 ${index + 1} / ${queue.length}…`);
      try {
        const article = await importGithubLibraryArticle(
          item.id,
          listRepo,
          item.updated_at,
        );
        succeeded += 1;
        await onImported(article);
      } catch (err) {
        failures.push({
          id: item.id,
          title: item.title,
          error: err instanceof Error ? err.message : '导入失败',
        });
      }
    }

    setImportSuccessCount(succeeded);
    setImportFailures(failures);
    setSelectedIds(new Set());
    setImportProgress(null);
    setImportBusy(false);
    if (succeeded > 0 && failures.length === 0) {
      setStatusMsg(`已导入 ${succeeded} 篇`);
    } else if (succeeded > 0) {
      setStatusMsg(`已导入 ${succeeded} 篇，${failures.length} 篇失败`);
    } else if (failures.length > 0) {
      setErrorMsg('所选文章均未能导入');
    }
  };

  const handleConfirmUpdate = async (item: AnnotatedGithubLibraryItem) => {
    if (updatingId) return;
    setUpdatingId(item.id);
    setErrorMsg(null);
    try {
      if (!listRepo || !listMatchesSavedRepo) {
        throw new Error('当前保存的仓库与清单不一致，请重新拉取清单');
      }
      if (item.localArticleId) {
        await onBeforeUpdate(item.localArticleId);
      }
      const article = await updateGithubLibraryArticle(
        item.id,
        listRepo,
        item.updated_at,
      );
      await onUpdated(article);
      setConfirmUpdateId(null);
      setStatusMsg(`已更新《${item.title}》`);
    } catch (err) {
      if (item.localArticleId) {
        await onUpdateFailed(item.localArticleId);
      }
      setErrorMsg(err instanceof Error ? err.message : '更新失败');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="github-library-panel">
      <form className="github-library-config" onSubmit={(e) => void handleSaveConfig(e)}>
        <div className="import-field">
          <label className="import-label" htmlFor={`${idPrefix}-repo`}>
            GitHub 仓库
          </label>
          <input
            id={`${idPrefix}-repo`}
            type="text"
            className="import-input"
            value={repoInput}
            disabled={configBusy || importBusy}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              configDirtyRef.current = true;
              setRepoInput(e.target.value);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
          />
        </div>

        <div className="import-field">
          <label className="import-label" htmlFor={`${idPrefix}-token`}>
            GitHub Token
          </label>
          <input
            id={`${idPrefix}-token`}
            type="password"
            className="import-input"
            value={tokenInput}
            disabled={configBusy || importBusy}
            autoComplete="off"
            placeholder={hasToken ? '已保存，留空则保持不变' : '粘贴 Fine-grained PAT'}
            onChange={(e) => {
              configDirtyRef.current = true;
              setTokenInput(e.target.value);
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
            }}
          />
        </div>

        <p className="github-library-note">
          仅需 Fine-grained PAT，并授予 Contents: Read-only。Token 只保存在本机，不会上传到其他服务。
        </p>

        <div className="github-library-config-actions">
          <button type="submit" className="quiet-link-btn" disabled={configBusy || importBusy}>
            {configBusy ? '正在保存…' : '保存设置'}
          </button>
          {hasToken ? (
            <button
              type="button"
              className="quiet-link-btn"
              disabled={configBusy || importBusy}
              onClick={() => void handleClearToken()}
            >
              清除 Token
            </button>
          ) : null}
          <button
            type="button"
            className="pill-primary"
            disabled={indexBusy || importBusy || configBusy}
            onClick={() => void handleFetchIndex()}
          >
            {indexBusy ? '正在拉取…' : '拉取清单'}
          </button>
        </div>
      </form>

      {annotatedItems ? (
        <div className="github-library-index">
          {groups.map((group) => (
            <section className="github-library-group" key={group.category}>
              <h3 className="github-library-group-title">{group.label}</h3>
              <ul className="github-library-list">
                {group.items.map((item) => {
                  const imported = item.status !== 'available';
                  const checked = selectedIds.has(item.id);
                  const confirming = confirmUpdateId === item.id;
                  return (
                    <li className="github-library-row" key={item.id}>
                      <label className={`github-library-row-main${imported ? ' is-imported' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={imported || importBusy}
                          onChange={() => toggleSelected(item.id, !imported)}
                        />
                        <span className="github-library-row-text">
                          <span className="github-library-row-title">{item.title}</span>
                          <span className="github-library-row-sub">
                            {item.source}
                            {' · '}
                            {item.sentence_count} 句
                            {' · '}
                            {formatUpdatedAt(item.updated_at)}
                          </span>
                        </span>
                      </label>
                      <div className="github-library-row-meta">
                        {item.status === 'imported' ? (
                          <span className="github-library-badge">已导入</span>
                        ) : null}
                        {item.status === 'update' ? (
                          confirming ? (
                            <button
                              type="button"
                              className="row-confirm-update"
                              disabled={updatingId !== null}
                              onClick={() => void handleConfirmUpdate(item)}
                            >
                              {updatingId === item.id ? '更新中…' : '确认更新'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="quiet-link-btn github-library-update-btn"
                              disabled={importBusy || updatingId !== null}
                              onClick={() => setConfirmUpdateId(item.id)}
                            >
                              有更新
                            </button>
                          )
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          <div className="github-library-import-bar">
            <span className="import-stats" aria-live="polite">
              {importProgress
                ? importProgress
                : selectedIds.size > 0
                  ? `已选 ${selectedIds.size} 篇`
                  : selectableCount > 0
                    ? '勾选尚未导入的文章'
                    : '没有可导入的新文章'}
            </span>
            <button
              type="button"
              className="pill-primary"
              disabled={importBusy || selectedIds.size === 0 || !listMatchesSavedRepo}
              onClick={() => void handleImportSelected()}
            >
              {importBusy ? '正在导入…' : '导入所选'}
            </button>
          </div>
        </div>
      ) : null}

      {importSuccessCount > 0 || importFailures.length > 0 ? (
        <div className="github-library-summary" role="status">
          {importSuccessCount > 0 ? <p>成功导入 {importSuccessCount} 篇，可在文章列表中打开。</p> : null}
          {importFailures.map((failure) => (
            <p className="import-error" key={failure.id}>
              {failure.title}：{failure.error}
            </p>
          ))}
        </div>
      ) : null}

      {errorMsg ? (
        <p className="import-error" role="alert">
          {errorMsg}
        </p>
      ) : statusMsg ? (
        <p className="github-library-status" aria-live="polite">
          {statusMsg}
        </p>
      ) : null}
    </div>
  );
}
