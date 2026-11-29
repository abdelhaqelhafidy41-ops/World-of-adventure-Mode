import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileJson,
  Filter,
  Hammer,
  ListChecks,
  MapPin,
  MinusCircle,
  Monitor,
  Smartphone,
  Upload,
  XCircle,
} from 'lucide-react';
import { ValidationPanel } from '@/src/components/panels/ValidationPanel';
import {
  CURRENT_GAME_VERSION,
  MIN_SUPPORTED_GAME_VERSION,
  WOA_MOD_API_SCHEMA,
  WOA_MOD_API_VERSION,
  WOA_PACKAGE_FORMAT_VERSION,
  assessManifestCompatibilityAndMigration,
  buildModCompatibilityInfo,
  migrateManifestGameCompatibility,
} from '@/src/core/api/woaModApiSpec';
import {
  ExportBlockedError,
  ExportWarningsConfirmationError,
  buildModProjectAsync,
  diagnoseWoamodSpawnArchive,
  exportModArchiveBlob,
  formatWoamodFilename,
  saveExportedPackage,
} from '@/src/core/builder/modBuilder';
import { serializeManifest } from '@/src/core/project/modScaffolder';
import { getBuildMetadata } from '@/src/core/version';
import { useI18n } from '@/src/i18n';
import {
  AndroidAccessDeniedError,
  getPlatformAdapter,
  reportAndroidAccessError,
} from '@/src/platform';
import {
  BuildHistoryEntry,
  BuildReport,
  ModManifest,
  ModProject,
  TargetPlatform,
  ValidationIssue,
  WoamodSpawnArchiveDiagnostics,
} from '@/src/types/mod';

interface BuildExportViewProps {
  project: ModProject;
  allProjects: ModProject[];
  defaultTarget: TargetPlatform;
  lastBuild: BuildReport | null;
  buildHistory?: BuildHistoryEntry[];
  onSaveBeforeExport?: () => Promise<void>;
  onBeforeBuildBackup?: () => Promise<void>;
  onBuildComplete: (report: BuildReport, recordInHistory?: boolean) => void;
  onUpdateManifest?: (patch: Partial<ModManifest>) => void;
  onInspectIssue?: (issue: ValidationIssue) => void;
  onLog: (
    level: 'info' | 'warn' | 'error' | 'success',
    source: string,
    message: string
  ) => void;
}

type BuildInspectorTab = 'pipeline' | 'contents' | 'pruned';

function formatByteSize(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const BuildExportView: React.FC<BuildExportViewProps> = ({
  project,
  allProjects,
  defaultTarget,
  lastBuild,
  buildHistory = [],
  onSaveBeforeExport,
  onBeforeBuildBackup,
  onBuildComplete,
  onUpdateManifest,
  onInspectIssue,
  onLog,
}) => {
  const { t, language } = useI18n();
  const [target, setTarget] = useState<TargetPlatform>(defaultTarget);
  const [isBuilding, setIsBuilding] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<BuildInspectorTab>('pipeline');
  const [pendingWarningReport, setPendingWarningReport] =
    useState<BuildReport | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    blob: Blob;
    existingName: string;
    suggestedName: string;
    confirmWarnings: boolean;
    report: BuildReport;
  } | null>(null);
  const [conflictNewName, setConflictNewName] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [inspectedSpawnDiag, setInspectedSpawnDiag] = useState<{
    filename: string;
    diagnostics: WoamodSpawnArchiveDiagnostics;
  } | null>(null);
  const [isInspectingArchive, setIsInspectingArchive] = useState(false);
  const [inspectArchiveError, setInspectArchiveError] = useState<string | null>(null);
  const inspectFileInputRef = useRef<HTMLInputElement | null>(null);

  const onBeforeBuildBackupRef = useRef(onBeforeBuildBackup);
  const onBuildCompleteRef = useRef(onBuildComplete);
  const onLogRef = useRef(onLog);
  const tRef = useRef(t);
  onBeforeBuildBackupRef.current = onBeforeBuildBackup;
  onBuildCompleteRef.current = onBuildComplete;
  onLogRef.current = onLog;
  tRef.current = t;

  const compatInfo = buildModCompatibilityInfo(project.manifest, target);
  const compatAssessment = assessManifestCompatibilityAndMigration(project.manifest);

  const targetFilename = formatWoamodFilename(
    project.manifest.name,
    project.manifest.modId
  );

  const runBuild = useCallback(
    async (emitLog = true) => {
      void language;
      setIsBuilding(true);
      try {
        if (emitLog && onBeforeBuildBackupRef.current) {
          await onBeforeBuildBackupRef.current();
        }
        const report = await buildModProjectAsync(project, target, allProjects);
        onBuildCompleteRef.current(report, emitLog);
        const val = report.validationReport;
        if (emitLog) {
          if (report.buildStatus === 'passed') {
            onLogRef.current(
              'success',
              'Builder',
              tRef.current('app.logBuiltPassed', {
                filename: report.packageFileName,
                size: formatByteSize(report.packagedBytes),
                assets: report.assetCount,
                objects: report.registeredObjectCount,
                ms: report.durationMs,
              })
            );
          } else if (report.buildStatus === 'passed_with_warnings') {
            onLogRef.current(
              'warn',
              'Builder',
              tRef.current('app.logBuiltWarnings', {
                filename: report.packageFileName,
                size: formatByteSize(report.packagedBytes),
                count: report.warnings.length,
              })
            );
          } else {
            onLogRef.current(
              'error',
              'Builder',
              tRef.current('app.logBuiltBlocked', {
                filename: report.packageFileName,
                count: val?.errorCount ?? 0,
              })
            );
          }
        }
        return report;
      } finally {
        setIsBuilding(false);
      }
    },
    [project, target, allProjects, language]
  );

  useEffect(() => {
    void runBuild(false);
  }, [runBuild]);

  const finalizeSavedExport = (
    saveResult: Awaited<ReturnType<typeof saveExportedPackage>>,
    filename: string,
    blobSize: number,
    report: BuildReport,
    confirmWarnings: boolean
  ) => {
    const noticeText =
      saveResult.directoryLabel && saveResult.fileName
        ? t('build.exportLocationConfirmed', {
            file: saveResult.fileName,
            directory: saveResult.directoryLabel,
          })
        : saveResult.locationLabel || filename;
    setSavedNotice(noticeText);
    onLog(
      confirmWarnings ? 'warn' : 'success',
      'Exporter',
      confirmWarnings
        ? t('app.logExportedWarnings', {
            filename: saveResult.fileName || filename,
            size: formatByteSize(blobSize),
            count: report.warnings.length,
          })
        : t('app.logExportedVerified', {
            filename: saveResult.fileName || filename,
            size: formatByteSize(blobSize),
          })
    );
    if (saveResult.locationLabel && saveResult.locationLabel !== filename) {
      onLog(
        'info',
        'Exporter',
        t('build.savedToLocation', { location: saveResult.locationLabel })
      );
    }
  };

  const executeExport = async (
    confirmWarnings: boolean,
    promptSaveDialog = false,
    conflictResolution: 'ask' | 'replace' | 'rename' = 'ask'
  ) => {
    setIsExporting(true);
    setSavedNotice(null);
    try {
      if (onSaveBeforeExport) {
        await onSaveBeforeExport();
      }
      await getPlatformAdapter().ensureFirstTimeStorageSetup?.();
      if (onBeforeBuildBackup) {
        await onBeforeBuildBackup();
      }
      const { blob, filename, report } = await exportModArchiveBlob(
        project,
        target,
        {
          allProjects,
          confirmWarnings,
        }
      );
      onBuildComplete(report, true);
      setPendingWarningReport(null);
      const saveResult = await saveExportedPackage(blob, filename, {
        promptSaveDialog,
        subdir: 'Exports',
        conflictResolution,
      });
      if (saveResult.cancelled) {
        return;
      }
      if (saveResult.conflict) {
        const suggested = saveResult.suggestedName || filename;
        setConflictNewName(suggested);
        setPendingConflict({
          blob,
          existingName: saveResult.existingName || filename,
          suggestedName: suggested,
          confirmWarnings,
          report,
        });
        return;
      }
      finalizeSavedExport(saveResult, filename, blob.size, report, confirmWarnings);
    } catch (err) {
      if (err instanceof ExportBlockedError) {
        onBuildComplete(err.report);
        onLog('error', 'Exporter', err.message);
      } else if (err instanceof ExportWarningsConfirmationError) {
        onBuildComplete(err.report);
        setPendingWarningReport(err.report);
      } else {
        if (err instanceof AndroidAccessDeniedError) {
          reportAndroidAccessError(err.operation, err, {
            permanentlyDenied: err.permanentlyDenied,
            retryAction: () =>
              void executeExport(confirmWarnings, promptSaveDialog, conflictResolution),
          });
        }
        onLog(
          'error',
          'Exporter',
          err instanceof Error ? err.message : t('build.exportFailed')
        );
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleResolveConflict = async (mode: 'replace' | 'rename') => {
    if (!pendingConflict) return;
    setIsExporting(true);
    try {
      const requestedName =
        mode === 'replace'
          ? pendingConflict.existingName
          : (conflictNewName.trim() || pendingConflict.suggestedName);
      const ensuredName = /\.woamod$/i.test(requestedName)
        ? requestedName
        : `${requestedName}.woamod`;
      const saveResult = await saveExportedPackage(pendingConflict.blob, ensuredName, {
        promptSaveDialog: false,
        subdir: 'Exports',
        conflictResolution: mode,
      });
      if (saveResult.conflict) {
        const nextSuggested = saveResult.suggestedName || ensuredName;
        setConflictNewName(nextSuggested);
        setPendingConflict({
          ...pendingConflict,
          existingName: ensuredName,
          suggestedName: nextSuggested,
        });
        return;
      }
      if (!saveResult.cancelled && saveResult.saved) {
        finalizeSavedExport(
          saveResult,
          ensuredName,
          pendingConflict.blob.size,
          pendingConflict.report,
          pendingConflict.confirmWarnings
        );
      }
      setPendingConflict(null);
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportManifestOnly = async () => {
    const blob = new Blob([serializeManifest(project.manifest)], {
      type: 'application/json',
    });
    try {
      const res = await saveExportedPackage(blob, 'mod.manifest.json', {
        promptSaveDialog: true,
      });
      if (!res.cancelled) {
        onLog('info', 'Exporter', t('app.logDownloadedManifest'));
      }
    } catch (err) {
      if (err instanceof AndroidAccessDeniedError) {
        reportAndroidAccessError(err.operation, err, {
          permanentlyDenied: err.permanentlyDenied,
          retryAction: () => void handleExportManifestOnly(),
        });
      }
      onLog(
        'error',
        'Exporter',
        err instanceof Error ? err.message : t('build.exportFailed')
      );
    }
  };

  const handleDownloadBuildReport = async () => {
    if (!lastBuild) return;
    const payload = {
      modName: lastBuild.modName,
      modId: lastBuild.modId,
      version: lastBuild.version,
      targetPlatform: lastBuild.targetPlatform,
      packageFileName: lastBuild.packageFileName,
      buildStatus: lastBuild.buildStatus,
      fileSizeBytes: lastBuild.packagedBytes,
      uncompressedBytes: lastBuild.estimatedBundleBytes,
      assetCount: lastBuild.assetCount,
      registeredObjectCount: lastBuild.registeredObjectCount,
      fileCount: lastBuild.fileCount,
      dependencies: lastBuild.dependencies,
      warnings: lastBuild.warnings.map((w) => ({
        code: w.code,
        file: w.file,
        object: w.object,
        property: w.property,
        problem: w.problem,
        suggestion: w.suggestion,
      })),
      pipelineSteps: lastBuild.pipelineSteps,
      prunedFiles: lastBuild.prunedFiles,
      packagedPaths: lastBuild.packagedPaths,
      spawnDiagnostics: lastBuild.spawnDiagnostics,
      packageDiagnostics: lastBuild.packageDiagnostics,
      timestamp: lastBuild.timestamp,
      durationMs: lastBuild.durationMs,
    };
    const reportBlob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const reportName = lastBuild.packageFileName.replace(/\.woamod$/i, '.build-report.json');
    try {
      const res = await saveExportedPackage(reportBlob, reportName, {
        promptSaveDialog: true,
      });
      if (!res.cancelled) {
        onLog('info', 'Builder', t('app.logDownloadedReport', { name: reportName }));
      }
    } catch (err) {
      if (err instanceof AndroidAccessDeniedError) {
        reportAndroidAccessError(err.operation, err, {
          permanentlyDenied: err.permanentlyDenied,
          retryAction: () => void handleDownloadBuildReport(),
        });
      }
      onLog(
        'error',
        'Builder',
        err instanceof Error ? err.message : t('build.exportFailed')
      );
    }
  };

  const activeSpawnDiag = inspectedSpawnDiag?.diagnostics ?? lastBuild?.spawnDiagnostics ?? null;
  const activePkgDiag = activeSpawnDiag?.packageDiagnostics ?? lastBuild?.packageDiagnostics ?? null;

  const handleInspectWoamodArchive = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsInspectingArchive(true);
    setInspectArchiveError(null);
    try {
      const buf = await file.arrayBuffer();
      const diagnostics = await diagnoseWoamodSpawnArchive(buf);
      setInspectedSpawnDiag({ filename: file.name, diagnostics });
    } catch (err) {
      setInspectArchiveError(
        err instanceof Error ? err.message : t('build.exportFailed')
      );
    } finally {
      setIsInspectingArchive(false);
    }
  };

  const validationReport = lastBuild?.validationReport ?? null;
  const errorCount = validationReport?.errorCount ?? 0;
  const warningCount = lastBuild?.warnings.length ?? validationReport?.warningCount ?? 0;
  const exportBlocked = lastBuild ? !lastBuild.success || errorCount > 0 : false;
  const displayFilename = lastBuild?.packageFileName ?? targetFilename;

  const statusLabel = !lastBuild
    ? t('build.statusPending')
    : lastBuild.buildStatus === 'blocked'
      ? t('build.statusBlocked')
      : lastBuild.buildStatus === 'passed_with_warnings'
        ? t('build.statusWarnings')
        : t('build.statusPassed');

  const targets: {
    id: TargetPlatform;
    label: string;
    detail: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'universal',
      label: t('platform.universal'),
      detail: t('build.platformUniversalDesc'),
      icon: <Hammer className="w-4 h-4" />,
    },
    {
      id: 'windows',
      label: t('platform.windows'),
      detail: t('build.platformWindowsDesc'),
      icon: <Monitor className="w-4 h-4" />,
    },
    {
      id: 'android',
      label: t('platform.android'),
      detail: t('build.platformAndroidDesc'),
      icon: <Smartphone className="w-4 h-4" />,
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-6 py-8 pb-20 md:pb-10">
      <div className="max-w-5xl mx-auto space-y-8">
        {/* Header Bar */}
        <div className="pb-6 border-b border-slate-200 dark:border-white/10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
              {t('build.title')}
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              <span dir="auto">{project.manifest.name}</span> ·{' '}
              <span dir="ltr" className="font-mono">{project.manifest.modId}</span> ·{' '}
              <span dir="ltr" className="font-mono">v{project.manifest.version}</span> ·{' '}
              {t('build.headerOutputLabel')}{' '}
              <span dir="ltr" className="font-mono text-slate-800 dark:text-slate-200">
                {displayFilename}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={isBuilding}
              onClick={() => void runBuild(true)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-white/15 dark:bg-[#121823] dark:text-slate-100 dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <Hammer className="w-3.5 h-3.5" />
              {isBuilding ? t('build.buildingBtn') : t('nav.buildMod')}
            </button>

            <button
              type="button"
              disabled={isExporting || isBuilding || exportBlocked}
              onClick={() => void executeExport(false, false, 'ask')}
              title={
                exportBlocked
                  ? t('build.exportBlockedTooltip', { count: errorCount })
                  : t('build.exportReadyTooltip', { filename: displayFilename })
              }
              className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[38px] ${
                exportBlocked
                  ? 'bg-red-600/15 text-red-700 border border-red-500/30 dark:text-red-300 cursor-not-allowed'
                  : 'bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-60'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              {isExporting
                ? t('build.exportingBtn')
                : exportBlocked
                  ? t('build.exportBlockedErrors', { count: errorCount })
                  : t('build.exportNamedBtn', { filename: displayFilename })}
            </button>

            <button
              type="button"
              disabled={isExporting || isBuilding || exportBlocked}
              onClick={() => void executeExport(false, true, 'replace')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-white/15 dark:bg-[#121823] dark:text-slate-100 dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0 min-h-[38px] disabled:opacity-50"
            >
              {t('build.saveAsBtn')}
            </button>
          </div>
        </div>

        {savedNotice && (
          <div className="px-4 py-2.5 rounded-lg border border-blue-500/30 bg-blue-500/10 text-xs text-blue-800 dark:text-blue-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-blue-500 shrink-0" />
            <span dir="auto">{savedNotice}</span>
          </div>
        )}

        {/* Game Compatibility / Legacy Migration Notice */}
        {compatAssessment.status !== 'compatible' && (
          <div
            className={`px-4 py-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 text-xs ${
              compatAssessment.status === 'error'
                ? 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-200'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {compatAssessment.status === 'error' ? (
                <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {compatAssessment.status === 'error'
                    ? t('compat.migrationErrorTitle')
                    : t('compat.migrationTitle')}
                </div>
                <p className="text-[11px] opacity-90">
                  {compatAssessment.status === 'error'
                    ? t('compat.migrationDescError', {
                        min: MIN_SUPPORTED_GAME_VERSION,
                        current: CURRENT_GAME_VERSION,
                        reason: compatAssessment.errors[0] ?? '',
                      })
                    : t('compat.migrationDescOlder', {
                        target:
                          compatAssessment.declaredTargetGameVersion ||
                          MIN_SUPPORTED_GAME_VERSION,
                        min: MIN_SUPPORTED_GAME_VERSION,
                        current: CURRENT_GAME_VERSION,
                      })}
                </p>
              </div>
            </div>

            {onUpdateManifest && (
              <button
                type="button"
                onClick={() => {
                  const migrated = migrateManifestGameCompatibility(project.manifest);
                  onUpdateManifest({
                    minGameVersion: migrated.minGameVersion,
                    supportedGameVersion: migrated.supportedGameVersion,
                    maxGameVersion: migrated.maxGameVersion,
                    minimumGameVersion: migrated.minimumGameVersion,
                    maximumGameVersion: migrated.maximumGameVersion,
                  });
                  onLog(
                    'success',
                    'Compatibility',
                    t('compat.migrationSuccessLog', {
                      name: project.manifest.name,
                      min: migrated.minGameVersion ?? MIN_SUPPORTED_GAME_VERSION,
                      max: migrated.maxGameVersion ?? CURRENT_GAME_VERSION,
                      target: migrated.supportedGameVersion,
                    })
                  );
                }}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
              >
                {compatAssessment.status === 'error'
                  ? t('compat.migrationActionFix', {
                      min: MIN_SUPPORTED_GAME_VERSION,
                      current: CURRENT_GAME_VERSION,
                    })
                  : t('compat.migrationActionUpdate', {
                      current: CURRENT_GAME_VERSION,
                    })}
              </button>
            )}
          </div>
        )}

        {/* Build Gate Status Banner */}
        {lastBuild && (
          <div
            className={`px-4 py-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 text-xs ${
              exportBlocked
                ? 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-200'
                : warningCount > 0
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
            }`}
          >
            <div className="flex items-center gap-2.5">
              {exportBlocked ? (
                <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              ) : warningCount > 0 ? (
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
              <span>
                {exportBlocked
                  ? t('build.bannerBlocked', { count: errorCount, filename: displayFilename })
                  : warningCount > 0
                    ? t('build.bannerWarnings', {
                        filename: displayFilename,
                        size: formatByteSize(lastBuild.packagedBytes),
                        count: warningCount,
                      })
                    : t('build.bannerPassed', {
                        filename: displayFilename,
                        size: formatByteSize(lastBuild.packagedBytes),
                      })}
              </span>
            </div>

            <div className="flex items-center gap-3 font-mono tabular-nums text-[11px] opacity-85">
              <span>{t('build.packagedFilesCount', { count: lastBuild.fileCount })}</span>
              <span>{t('build.assetsCount', { count: lastBuild.assetCount })}</span>
              <span dir="ltr">{lastBuild.durationMs} ms</span>
            </div>
          </div>
        )}

        {/* Build Report Card */}
        {lastBuild && (
          <section className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121823] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t('build.reportTitle')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                  {t('build.reportSubtitle', {
                    time: new Date(lastBuild.timestamp).toLocaleTimeString(),
                    target: lastBuild.targetPlatform.toUpperCase(),
                    ms: lastBuild.durationMs,
                  })}
                </p>
              </div>

              <button
                type="button"
                onClick={handleDownloadBuildReport}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-white/15 dark:bg-[#0B0F17] dark:text-slate-200 dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
              >
                <FileJson className="w-3.5 h-3.5" />
                {t('build.downloadReportBtn')}
              </button>
            </div>

            {/* Required Report Fields */}
            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-white/10 border-b border-slate-200 dark:border-white/10">
              <div className="p-4 space-y-1">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colStatus')}
                </dt>
                <dd
                  className={`text-sm font-semibold flex items-center gap-1.5 ${
                    lastBuild.buildStatus === 'blocked'
                      ? 'text-red-600 dark:text-red-400'
                      : lastBuild.buildStatus === 'passed_with_warnings'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {lastBuild.buildStatus === 'blocked' ? (
                    <XCircle className="w-4 h-4 shrink-0" />
                  ) : lastBuild.buildStatus === 'passed_with_warnings' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>{statusLabel}</span>
                </dd>
              </div>

              <div className="p-4 space-y-1">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colModName')}
                </dt>
                <dd dir="auto" className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {lastBuild.modName}
                </dd>
                <div dir="ltr" className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                  {lastBuild.packageFileName}
                </div>
              </div>

              <div className="p-4 space-y-1">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colModIdVer')}
                </dt>
                <dd dir="ltr" className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {lastBuild.modId}
                </dd>
                <div dir="ltr" className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  v{lastBuild.version}
                </div>
              </div>

              <div className="p-4 space-y-1">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colFileSize')}
                </dt>
                <dd dir="ltr" className="text-sm font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {lastBuild.success
                    ? formatByteSize(lastBuild.packagedBytes)
                    : t('build.notPackaged')}
                </dd>
                <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {lastBuild.success
                    ? `${formatByteSize(lastBuild.estimatedBundleBytes)} (${t('build.summaryRawSize')})`
                    : t('build.resolveErrorsToPkg')}
                </div>
              </div>
            </dl>

            <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-white/10">
              <div className="p-4 space-y-1">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colAssetCount')}
                </dt>
                <dd dir="ltr" className="text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {lastBuild.assetCount}
                </dd>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {t('build.unusedExcluded', {
                    count: lastBuild.prunedFiles.filter((p) => p.reason === 'unused-asset').length,
                  })}
                </div>
              </div>

              <div className="p-4 space-y-1">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colRegisteredObj')}
                </dt>
                <dd dir="ltr" className="text-lg font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {lastBuild.registeredObjectCount}
                </dd>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {t('build.objTypesHint')}
                </div>
              </div>

              <div className="p-4 space-y-1.5">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colDeps', { count: lastBuild.dependencies.length })}
                </dt>
                <dd className="text-xs text-slate-800 dark:text-slate-200">
                  {lastBuild.dependencies.length === 0 ? (
                    <span className="text-slate-500 dark:text-slate-400">
                      {t('build.standaloneNoDeps')}
                    </span>
                  ) : (
                    <ul className="space-y-1">
                      {lastBuild.dependencies.map((dep) => (
                        <li
                          key={dep.modId}
                          dir="ltr"
                          className="font-mono text-[11px] flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{dep.modId}</span>
                          <span className="text-slate-500 dark:text-slate-400 shrink-0">
                            {dep.versionRange}
                            {dep.optional ? ` (${t('apiDocs.optionalShort')})` : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </dd>
              </div>

              <div className="p-4 space-y-1.5">
                <dt className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {t('build.colWarnings', { count: lastBuild.warnings.length })}
                </dt>
                <dd className="text-xs text-slate-800 dark:text-slate-200">
                  {lastBuild.warnings.length === 0 ? (
                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                      {t('build.zeroWarnings')}
                    </span>
                  ) : (
                    <ul className="space-y-1">
                      {lastBuild.warnings.slice(0, 2).map((w) => (
                        <li
                          key={w.id}
                          className="text-[11px] text-amber-700 dark:text-amber-300 truncate"
                          title={w.problem}
                        >
                          <span dir="ltr" className="font-mono">{w.code}</span>: {w.problem}
                        </li>
                      ))}
                      {lastBuild.warnings.length > 2 && (
                        <li className="text-[11px] text-slate-500 dark:text-slate-400">
                          {t('build.moreWarningsBelow', { count: lastBuild.warnings.length - 2 })}
                        </li>
                      )}
                    </ul>
                  )}
                </dd>
              </div>
            </dl>
          </section>
        )}

        {/* Target Platform Selection */}
        <section className="space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('build.targetPlatform')}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {targets.map((tgt) => {
              const active = target === tgt.id;
              return (
                <button
                  key={tgt.id}
                  type="button"
                  onClick={() => setTarget(tgt.id)}
                  className={`text-start p-4 rounded-lg border transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-600/10'
                      : 'border-slate-200 dark:border-white/10 bg-white dark:bg-[#121823] hover:border-slate-300 dark:hover:border-white/20'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                    <span className={active ? 'text-blue-500' : 'text-slate-400'}>
                      {tgt.icon}
                    </span>
                    {tgt.label}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {tgt.detail}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Build Pipeline, Archive Structure & Pruned Files */}
        {lastBuild && (
          <section className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121823] overflow-hidden">
            <div className="px-4 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0E131D] flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 overflow-x-auto">
                {(
                  [
                    {
                      id: 'pipeline',
                      label: t('build.tabPipeline', { count: lastBuild.pipelineSteps.length }),
                      icon: <ListChecks className="w-3.5 h-3.5" />,
                    },
                    {
                      id: 'contents',
                      label: t('build.tabContents', { count: lastBuild.packagedPaths.length }),
                      icon: <Archive className="w-3.5 h-3.5" />,
                    },
                    {
                      id: 'pruned',
                      label: t('build.tabPruned', { count: lastBuild.prunedFiles.length }),
                      icon: <Filter className="w-3.5 h-3.5" />,
                    },
                  ] as const
                ).map((tab) => {
                  const active = inspectorTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setInspectorTab(tab.id)}
                      className={`relative inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab.icon}
                      {tab.label}
                      {active && (
                        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-blue-600 dark:bg-blue-400" />
                      )}
                    </button>
                  );
                })}
              </div>

              <span dir="ltr" className="text-[11px] font-mono text-slate-500 dark:text-slate-400 py-2">
                {lastBuild.packageFileName}
              </span>
            </div>

            {inspectorTab === 'pipeline' && (
              <div className="divide-y divide-slate-200 dark:divide-white/10">
                {lastBuild.pipelineSteps.map((step) => (
                  <div
                    key={step.step}
                    className="px-4 py-2.5 flex items-start justify-between gap-4 text-xs"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <span dir="ltr" className="font-mono text-[11px] tabular-nums text-slate-400 mt-0.5 w-4 shrink-0">
                        {step.step}.
                      </span>
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {step.label}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {step.detail}
                        </p>
                      </div>
                    </div>

                    <div className="inline-flex items-center gap-1.5 shrink-0 font-medium text-[11px]">
                      {step.status === 'passed' ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                          <span className="text-emerald-700 dark:text-emerald-400">
                            {t('build.stepPassed')}
                          </span>
                        </>
                      ) : step.status === 'warning' ? (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                          <span className="text-amber-700 dark:text-amber-400">
                            {t('build.stepWarning')}
                          </span>
                        </>
                      ) : step.status === 'failed' ? (
                        <>
                          <XCircle className="w-3.5 h-3.5 text-red-500" />
                          <span className="text-red-700 dark:text-red-400">
                            {t('build.stepFailed')}
                          </span>
                        </>
                      ) : (
                        <>
                          <MinusCircle className="w-3.5 h-3.5 text-slate-400" />
                          <span className="text-slate-500 dark:text-slate-400">
                            {t('build.stepSkipped')}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {inspectorTab === 'contents' && (
              <div className="p-4 space-y-3">
                {lastBuild.packagedPaths.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('build.noContentsBlocked')}
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('build.verifiedLayoutNote', { filename: lastBuild.packageFileName })}
                    </p>
                    <div dir="ltr" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 max-h-64 overflow-y-auto pe-1">
                      {lastBuild.packagedPaths.map((p) => (
                        <div
                          key={p}
                          className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17] font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate"
                          title={p}
                        >
                          {p}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {inspectorTab === 'pruned' && (
              <div className="p-4">
                {lastBuild.prunedFiles.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('build.noPrunedFiles')}
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-white/10 border border-slate-200 dark:border-white/10 rounded-md overflow-hidden">
                    {lastBuild.prunedFiles.map((item) => (
                      <div
                        key={`${item.reason}_${item.path}`}
                        className="px-3 py-2 flex items-center justify-between gap-3 text-xs bg-slate-50 dark:bg-[#0B0F17]"
                      >
                        <span dir="ltr" className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate">
                          {item.path}
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          {item.reason === 'dev-only'
                            ? t('build.pruneReasonDev')
                            : item.reason === 'unused-asset'
                              ? t('build.pruneReasonUnused')
                              : t('build.pruneReasonUnsupported')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* Package Verification & World Spawn Diagnostics */}
        <section className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121823] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0E131D] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <MapPin className="w-4 h-4 text-blue-500 shrink-0" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('build.pkgDiagTitle')}
              </h2>
              {activeSpawnDiag && (
                <span
                  dir="ltr"
                  className={`px-2 py-0.5 rounded text-[11px] font-mono font-semibold ${
                    !activeSpawnDiag.valid || (activePkgDiag && !activePkgDiag.valid)
                      ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                      : activeSpawnDiag.totalRules > 0
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200 text-slate-700 dark:bg-white/10 dark:text-slate-300'
                  }`}
                >
                  {activeSpawnDiag.totalRules}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {inspectedSpawnDiag && (
                <button
                  type="button"
                  onClick={() => {
                    setInspectedSpawnDiag(null);
                    setInspectArchiveError(null);
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-[#121823] dark:text-slate-200 dark:hover:bg-white/5 transition-colors whitespace-nowrap"
                >
                  {t('build.spawnDiagResetBtn')}
                </button>
              )}
              <input
                ref={inspectFileInputRef}
                type="file"
                accept=".woamod,.zip"
                className="hidden"
                onChange={(e) => void handleInspectWoamodArchive(e)}
              />
              <button
                type="button"
                disabled={isInspectingArchive}
                onClick={() => inspectFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-[#121823] dark:text-slate-200 dark:hover:bg-white/5 transition-colors whitespace-nowrap disabled:opacity-60"
              >
                <Upload className="w-3.5 h-3.5" />
                {isInspectingArchive
                  ? t('build.spawnDiagInspecting')
                  : t('build.spawnDiagInspectBtn')}
              </button>
            </div>
          </div>

          <div className="p-5 space-y-4">
            {inspectArchiveError && (
              <div className="px-3.5 py-2.5 rounded-md border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300">
                {inspectArchiveError}
              </div>
            )}

            {activePkgDiag && (
              <div className="space-y-4 pb-4 border-b border-slate-200 dark:border-white/10">
                {/* Package Overview */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-2.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('build.colModName')}
                    </div>
                    <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {activePkgDiag.modName}
                    </div>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('build.colModIdVer')}
                    </div>
                    <div dir="ltr" className="mt-0.5 font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {activePkgDiag.modId} v{activePkgDiag.version}
                    </div>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('build.pkgDiagSchema')}
                    </div>
                    <div dir="ltr" className="mt-0.5 font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                      {activePkgDiag.schemaVersion ? `v${activePkgDiag.schemaVersion}` : 'v1'}
                    </div>
                  </div>
                  <div className="p-2.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t('build.pkgDiagIntegrity')}
                    </div>
                    <div
                      className={`mt-0.5 font-semibold inline-flex items-center gap-1 ${
                        activePkgDiag.valid
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {activePkgDiag.valid ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {t('build.spawnDiagVerifiedOk')}
                        </>
                      ) : (
                        <>
                          <XCircle className="w-3.5 h-3.5" />
                          {t('build.spawnDiagVerifiedErr')}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Content Breakdown */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {t('build.pkgDiagContentGrid')}
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px]">
                    {(
                      [
                        ['build.pkgCount.items', activePkgDiag.contentCounts.items],
                        ['build.pkgCount.weapons', activePkgDiag.contentCounts.weapons],
                        ['build.pkgCount.armor', activePkgDiag.contentCounts.armor],
                        ['build.pkgCount.npcs', activePkgDiag.contentCounts.npcs],
                        ['build.pkgCount.monsters', activePkgDiag.contentCounts.monsters],
                        ['build.pkgCount.buildings', activePkgDiag.contentCounts.buildings],
                        ['build.pkgCount.worldObjects', activePkgDiag.contentCounts.worldObjects],
                        ['build.pkgCount.quests', activePkgDiag.contentCounts.quests],
                        ['build.pkgCount.recipes', activePkgDiag.contentCounts.recipes],
                        ['build.pkgCount.lootTables', activePkgDiag.contentCounts.lootTables],
                        ['build.pkgCount.dialogues', activePkgDiag.contentCounts.dialogues],
                        ['build.pkgCount.animations', activePkgDiag.contentCounts.animations],
                        ['build.pkgCount.audioCues', activePkgDiag.contentCounts.audioCues],
                        ['build.pkgCount.materials', activePkgDiag.contentCounts.materials],
                        ['build.pkgCount.prefabs', activePkgDiag.contentCounts.prefabs],
                        ['build.pkgCount.aiBehaviors', activePkgDiag.contentCounts.aiBehaviors],
                        ['build.pkgCount.worldMaps', activePkgDiag.contentCounts.worldMaps],
                        ['build.pkgCount.proceduralRules', activePkgDiag.contentCounts.proceduralRules],
                        ['build.pkgCount.logicGraphs', activePkgDiag.contentCounts.visualLogicGraphs],
                        ['build.pkgCount.events', activePkgDiag.contentCounts.events],
                        ['build.pkgCount.activeSpawns', activePkgDiag.contentCounts.activeWorldSpawns],
                        ['build.pkgCount.standaloneSpawns', activePkgDiag.contentCounts.standaloneSpawns],
                        ['build.pkgCount.customProps', activePkgDiag.contentCounts.customPropertiesCount],
                      ] as const
                    ).map(([labelKey, count]) => (
                      <div
                        key={labelKey}
                        className={`px-2.5 py-1.5 rounded border flex items-center justify-between gap-2 ${
                          count > 0
                            ? 'border-blue-500/30 bg-blue-500/5 text-slate-900 dark:text-slate-100'
                            : 'border-slate-200 dark:border-white/10 bg-slate-50/70 dark:bg-[#0B0F17]/60 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        <span className="truncate">{t(labelKey)}</span>
                        <span dir="ltr" className="font-mono font-semibold tabular-nums">
                          {count}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Asset & Integrity Health */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {t('build.pkgDiagAssetHealth')}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-[11px]">
                    <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">{t('build.pkgAsset.total')}</span>
                      <span dir="ltr" className="font-mono font-semibold">{activePkgDiag.assetCounts.total}</span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">{t('build.pkgAsset.models')}</span>
                      <span dir="ltr" className="font-mono font-semibold">{activePkgDiag.assetCounts.models}</span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">{t('build.pkgAsset.textures')}</span>
                      <span dir="ltr" className="font-mono font-semibold">{activePkgDiag.assetCounts.textures}</span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">{t('build.pkgAsset.audio')}</span>
                      <span dir="ltr" className="font-mono font-semibold">{activePkgDiag.assetCounts.audio}</span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">{t('build.pkgAsset.shaVerified')}</span>
                      <span
                        dir="ltr"
                        className={`font-mono font-semibold ${
                          activePkgDiag.assetCounts.hashMismatches > 0
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {activePkgDiag.assetCounts.hashesVerified}/{activePkgDiag.assetCounts.total}
                      </span>
                    </div>
                    <div className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17] flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">{t('build.pkgAsset.locales')}</span>
                      <span dir="ltr" className="font-mono font-semibold truncate" title={activePkgDiag.localizationLocales.join(', ')}>
                        {activePkgDiag.localizationLocales.length} ({activePkgDiag.localizedKeyCount})
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    <span>
                      {t('build.pkgAsset.manifestStatus')}:{' '}
                      <strong className={activePkgDiag.assetCounts.hasAssetManifest ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                        {activePkgDiag.assetCounts.hasAssetManifest ? t('build.pkgAsset.manifestPresent') : t('build.pkgAsset.manifestMissing')}
                      </strong>
                    </span>
                    <span>
                      {t('build.pkgAsset.leakedPaths')}:{' '}
                      <strong className={activePkgDiag.leakedOsPaths.length > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}>
                        {activePkgDiag.leakedOsPaths.length}
                      </strong>
                    </span>
                    <span>
                      {t('build.pkgAsset.missingRefs')}:{' '}
                      <strong className={activePkgDiag.missingReferences.length > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}>
                        {activePkgDiag.missingReferences.length}
                      </strong>
                    </span>
                  </div>
                </div>

                {activePkgDiag.errors.length > 0 && (
                  <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 space-y-1 text-xs text-red-700 dark:text-red-300">
                    {activePkgDiag.errors.map((err, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{err}</span>
                      </div>
                    ))}
                  </div>
                )}

                {activePkgDiag.warnings.length > 0 && (
                  <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 space-y-1 text-xs text-amber-800 dark:text-amber-200">
                    {activePkgDiag.warnings.map((warn, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{warn}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeSpawnDiag && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p
                      className={`text-xs font-semibold ${
                        !activeSpawnDiag.valid
                          ? 'text-red-700 dark:text-red-300'
                          : activeSpawnDiag.totalRules > 0
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {language === 'ar'
                        ? activeSpawnDiag.summaryAr
                        : activeSpawnDiag.summaryEn}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      {inspectedSpawnDiag
                        ? t('build.spawnDiagSourceArchive', {
                            filename: inspectedSpawnDiag.filename,
                          })
                        : t('build.spawnDiagSourceBuild', {
                            filename: lastBuild?.packageFileName ?? targetFilename,
                          })}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    <span>
                      {t('build.spawnDiagSpawnsJsonCount', {
                        count: activeSpawnDiag.spawnsJsonRuleCount,
                      })}
                    </span>
                    <span>
                      {t('build.spawnDiagInlineCount', {
                        count: activeSpawnDiag.inlineEntityRuleCount,
                      })}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-sans font-semibold ${
                        activeSpawnDiag.valid
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {activeSpawnDiag.valid ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {t('build.spawnDiagVerifiedOk')}
                        </>
                      ) : (
                        <>
                          <XCircle className="w-3.5 h-3.5" />
                          {t('build.spawnDiagVerifiedErr')}
                        </>
                      )}
                    </span>
                  </div>
                </div>

                {activeSpawnDiag.errors.length > 0 && (
                  <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 space-y-1 text-xs text-red-700 dark:text-red-300">
                    {activeSpawnDiag.errors.map((err, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{err}</span>
                      </div>
                    ))}
                  </div>
                )}

                {activeSpawnDiag.rules.length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 dark:border-white/10 rounded-md">
                    <table className="w-full text-start border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0E131D] text-[11px] text-slate-500 dark:text-slate-400">
                          <th className="py-2 px-3 font-medium">
                            {t('build.spawnDiagColSpawnId')}
                          </th>
                          <th className="py-2 px-3 font-medium">
                            {t('build.spawnDiagColTarget')}
                          </th>
                          <th className="py-2 px-3 font-medium">
                            {t('build.spawnDiagColPosition')}
                          </th>
                          <th className="py-2 px-3 font-medium text-end">
                            {t('build.spawnDiagColQuantity')}
                          </th>
                          <th className="py-2 px-3 font-medium">
                            {t('build.spawnDiagColConditions')}
                          </th>
                          <th className="py-2 px-3 font-medium">
                            {t('build.spawnDiagColSource')}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                        {activeSpawnDiag.rules.map((rule) => (
                          <tr key={`${rule.contentId}_${rule.spawnId}`}>
                            <td
                              dir="ltr"
                              className="py-2 px-3 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                            >
                              {rule.spawnId}
                            </td>
                            <td className="py-2 px-3 text-[11px]">
                              <div className="font-medium text-slate-800 dark:text-slate-200">
                                {rule.contentName || rule.contentId}
                              </div>
                              <div
                                dir="ltr"
                                className="font-mono text-[10px] text-slate-500 dark:text-slate-400"
                              >
                                {rule.contentType} · {rule.contentId}
                              </div>
                            </td>
                            <td
                              dir="ltr"
                              className="py-2 px-3 font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-300"
                            >
                              ({rule.position.x}, {rule.position.y}, {rule.position.z})
                            </td>
                            <td
                              dir="ltr"
                              className="py-2 px-3 font-mono text-[11px] tabular-nums text-end text-slate-800 dark:text-slate-200"
                            >
                              {rule.quantity}
                            </td>
                            <td
                              dir="ltr"
                              className="py-2 px-3 font-mono text-[11px] text-slate-600 dark:text-slate-300"
                            >
                              {rule.conditionsSummary}
                            </td>
                            <td
                              dir="ltr"
                              className="py-2 px-3 font-mono text-[10px] text-slate-500 dark:text-slate-400"
                            >
                              {rule.sourceFiles.join(', ')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* Comprehensive Validation Panel */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t('build.validationReportTitle')}
            </h2>
            <button
              type="button"
              onClick={handleExportManifestOnly}
              className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <FileJson className="w-3.5 h-3.5" />
              {t('build.downloadManifestOnly')}
            </button>
          </div>

          <ValidationPanel
            report={validationReport}
            isValidating={isBuilding}
            onRunValidation={() => void runBuild(true)}
            onInspectIssue={onInspectIssue}
          />
        </section>

        {/* Mod API & Backward Compatibility Guarantee */}
        <section className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121823] p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t('build.compatHeader')}
            </h2>
            <span dir="ltr" className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {WOA_MOD_API_SCHEMA} v{WOA_MOD_API_VERSION} · Format v{WOA_PACKAGE_FORMAT_VERSION}
            </span>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('compat.currentGameVersion')} · {t('compat.minSupportedGameVersion')}
              </dt>
              <dd dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                {CURRENT_GAME_VERSION} (Min: {MIN_SUPPORTED_GAME_VERSION})
              </dd>
              <dd dir="ltr" className="mt-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                Creator v{getBuildMetadata().modCreatorVersion} · {t('build.metaSchemaPrefix')} v{getBuildMetadata().contentSchemaVersion} · {getBuildMetadata().gameVersionSource}
              </dd>
            </div>
            <div className="p-3 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('compat.minGameVersion')} / {t('compat.targetGameVersion')} / {t('compat.maxGameVersion')}
              </dt>
              <dd dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                {compatAssessment.declaredMinGameVersion} · {compatAssessment.declaredTargetGameVersion || '—'} · {compatAssessment.declaredMaxGameVersion}
              </dd>
              {compatInfo.compatibilityRange?.expression && (
                <dd dir="ltr" className="mt-0.5 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  {compatInfo.compatibilityRange.expression}
                </dd>
              )}
            </div>
            <div className="p-3 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">
                {t('compat.statusLabel')}
              </dt>
              <dd
                className={`mt-1 font-semibold ${
                  compatAssessment.status === 'error'
                    ? 'text-red-600 dark:text-red-400'
                    : compatAssessment.status === 'migration_recommended'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {compatAssessment.status === 'error'
                  ? t('compat.statusError')
                  : compatAssessment.status === 'migration_recommended'
                    ? t('compat.statusMigrationRecommended')
                    : t('compat.statusCompatible')}
              </dd>
            </div>
            <div className="p-3 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">{t('build.compatExecModel')}</dt>
              <dd className="mt-1 font-semibold text-emerald-700 dark:text-emerald-400">
                {t('build.compatExecValue')}
              </dd>
            </div>
            <div className="p-3 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">{t('build.compatBackward')}</dt>
              <dd dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                {compatInfo.compatiblePackageFormats.map((v) => `v${v}`).join(' & ')}
              </dd>
            </div>
            <div className="p-3 rounded border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0B0F17]">
              <dt className="text-[11px] text-slate-500 dark:text-slate-400">{t('build.compatEmbeddedFile')}</dt>
              <dd dir="ltr" className="mt-1 font-mono font-semibold text-slate-900 dark:text-slate-100">
                compatibility.json
              </dd>
            </div>
          </dl>
        </section>

        {/* Build History */}
        <section className="rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121823] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t('build.historyTitle', { count: buildHistory.length })}
            </h2>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {t('build.historyLocalNote')}
            </span>
          </div>
          {buildHistory.length === 0 ? (
            <div className="p-5 text-xs text-slate-500 dark:text-slate-400">
              {t('build.historyEmpty')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0E131D] text-[11px] text-slate-500 dark:text-slate-400">
                    <th className="py-2 px-4 font-medium">{t('build.histTimestamp')}</th>
                    <th className="py-2 px-4 font-medium">{t('build.histVersion')}</th>
                    <th className="py-2 px-4 font-medium">{t('build.histTarget')}</th>
                    <th className="py-2 px-4 font-medium">{t('build.histStatus')}</th>
                    <th className="py-2 px-4 font-medium text-end">{t('build.histSize')}</th>
                    <th className="py-2 px-4 font-medium text-end">{t('build.histAssets')}</th>
                    <th className="py-2 px-4 font-medium text-end">{t('build.histObjects')}</th>
                    <th className="py-2 px-4 font-medium text-end">{t('build.histDuration')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-white/10">
                  {buildHistory.map((h) => (
                    <tr key={h.id}>
                      <td dir="ltr" className="py-2 px-4 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                        {new Date(h.timestamp).toLocaleString()}
                      </td>
                      <td dir="ltr" className="py-2 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        v{h.version}
                      </td>
                      <td dir="ltr" className="py-2 px-4 uppercase font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {h.targetPlatform}
                      </td>
                      <td className="py-2 px-4">
                        <span
                          className={`font-medium ${
                            h.buildStatus === 'blocked'
                              ? 'text-red-600 dark:text-red-400'
                              : h.buildStatus === 'passed_with_warnings'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {h.buildStatus === 'blocked'
                            ? t('build.histBlocked', { count: h.errorCount })
                            : h.buildStatus === 'passed_with_warnings'
                              ? t('build.histWarnings', { count: h.warningCount })
                              : t('build.stepPassed')}
                        </span>
                      </td>
                      <td dir="ltr" className="py-2 px-4 text-end font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {h.packagedBytes > 0 ? formatByteSize(h.packagedBytes) : '—'}
                      </td>
                      <td dir="ltr" className="py-2 px-4 text-end font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {h.assetCount}
                      </td>
                      <td dir="ltr" className="py-2 px-4 text-end font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {h.registeredObjectCount}
                      </td>
                      <td dir="ltr" className="py-2 px-4 text-end font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {h.durationMs} ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* Warning Confirmation Modal before Exporting */}
      {pendingWarningReport?.validationReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white dark:border-white/10 dark:bg-[#121823] overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t('build.warningModalTitle')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {t('build.warningModalDesc', {
                    count: pendingWarningReport.warnings.length,
                    filename: pendingWarningReport.packageFileName,
                  })}
                </p>
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto divide-y divide-slate-200 dark:divide-white/10">
              {pendingWarningReport.warnings.map((warn) => (
                <div key={warn.id} className="px-5 py-3 text-xs space-y-1">
                  <div dir="ltr" className="font-mono text-[11px] text-amber-700 dark:text-amber-400">
                    {warn.code} · {warn.file} · {warn.property}
                  </div>
                  <p className="text-slate-800 dark:text-slate-200">
                    {warn.problem}
                  </p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {t('build.suggestionPrefix', { text: warn.suggestion })}
                  </p>
                </div>
              ))}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0E131D] flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setPendingWarningReport(null)}
                className="px-4 py-2 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-[#121823] dark:text-slate-200 dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
              >
                {t('build.reviewWarningsBtn')}
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void executeExport(true, false, 'ask')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-amber-600 text-white hover:bg-amber-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <Download className="w-3.5 h-3.5" />
                {isExporting
                  ? t('build.exportingBtn')
                  : t('build.exportNamedBtn', { filename: pendingWarningReport.packageFileName })}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Export Conflict Modal */}
      {pendingConflict && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white dark:border-white/10 dark:bg-[#121823] overflow-hidden shadow-xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-white/10 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t('build.exportConflictTitle')}
              </h3>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                {t('build.exportConflictDesc', {
                  filename: pendingConflict.existingName,
                })}
              </p>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  {t('build.newFilenameLabel')}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={conflictNewName}
                  onChange={(e) => setConflictNewName(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-md border border-slate-300 bg-white text-slate-900 dark:border-white/10 dark:bg-[#0B0F17] dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#0E131D] flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setPendingConflict(null)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-[#121823] dark:text-slate-200 dark:hover:bg-white/5"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void handleResolveConflict('replace')}
                className="px-3.5 py-1.5 text-xs font-medium rounded-md border border-amber-500/40 bg-amber-500/15 text-amber-800 hover:bg-amber-500/25 dark:text-amber-200"
              >
                {t('build.replaceExistingBtn')}
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void handleResolveConflict('rename')}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-500"
              >
                {t('build.saveNewFilenameBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
