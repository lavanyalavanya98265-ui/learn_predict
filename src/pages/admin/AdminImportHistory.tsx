import React, { useEffect, useState, useCallback } from 'react';
import { History, HardDriveDownload, RotateCcw, Plus, Download, Eye } from 'lucide-react';
import { api, getApiToken, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { LoadingState, ErrorBanner, EmptyState, Modal, PerformanceIndicator, exportToCSV } from '../../components/UI';

interface ImportHistoryItem {
  id: number;
  file_name: string;
  category: string;
  import_mode: string;
  total_rows: number;
  inserted_count: number;
  updated_count: number;
  rejected_count: number;
  status: string;
  backup_file_name: string | null;
  backup_label: string | null;
  rejected_rows: Array<{ rowNumber: number; rawData: Record<string, unknown>; reason: string }>;
  imported_by: string;
  created_at: string;
}

interface BackupItem {
  id: number;
  mode: string;
  category: string;
  label: string;
  file_name: string;
  summary: Record<string, number>;
  created_by: string;
  created_at: string;
}

export function AdminImportHistory() {
  const { showToast } = useToast();
  const { dataMode, refreshDataMode } = useAuth();

  const [history, setHistory] = useState<ImportHistoryItem[]>([]);
  const [backups, setBackups] = useState<BackupItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [creatingBackup, setCreatingBackup] = useState(false);
  const [backupLabel, setBackupLabel] = useState('');
  const [restoreTarget, setRestoreTarget] = useState<BackupItem | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [rejectedModalItem, setRejectedModalItem] = useState<ImportHistoryItem | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hRes, bRes] = await Promise.all([
        api.get<{ history: ImportHistoryItem[] }>('/admin/data/history'),
        api.get<{ backups: BackupItem[] }>('/admin/data/backups'),
      ]);
      setHistory(hRes.data.history || []);
      setBackups(bRes.data.backups || []);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, dataMode]);

  const handleCreateBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingBackup(true);
    try {
      await api.post('/admin/data/backups', {
        label: backupLabel.trim() || `Manual ${dataMode.toUpperCase()} Backup`,
      });
      setBackupLabel('');
      showToast('Database snapshot backup created successfully.', 'success');
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDownloadBackup = async (backup: BackupItem) => {
    try {
      const token = getApiToken();
      const res = await fetch(`/api/admin/data/backups/${backup.id}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Failed to download backup snapshot.');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = backup.file_name;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`Downloaded ${backup.file_name}`, 'success');
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreTarget) return;
    setRestoring(true);
    try {
      await api.post(`/admin/data/backups/${restoreTarget.id}/restore`, { confirm: true });
      showToast(`Restored snapshot "${restoreTarget.label}"`, 'success');
      setRestoreTarget(null);
      await refreshDataMode();
      await load();
    } catch (err) {
      showToast(getErrorMessage(err), 'error');
    } finally {
      setRestoring(false);
    }
  };

  if (loading) return <LoadingState message="Loading import history and backup snapshots..." />;
  if (error) return <ErrorBanner message={error} onRetry={() => void load()} />;

  return (
    <div className="space-y-6">
      {/* Create Manual Backup Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Dataset Backups & Rollback ({dataMode === 'college' ? 'College Mode' : 'Demo Mode'})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatic snapshots are created before any category replacement. You can also capture or restore snapshots at any time.
          </p>
        </div>
        <form onSubmit={handleCreateBackup} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={backupLabel}
            onChange={(e) => setBackupLabel(e.target.value)}
            placeholder="Snapshot label (optional)"
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
          <button
            type="submit"
            disabled={creatingBackup}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#0B1426] hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            {creatingBackup ? 'Creating...' : 'Create Backup Snapshot'}
          </button>
        </form>
      </div>

      {/* Import History Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-blue-600" />
          <h3 className="text-base font-semibold text-slate-900">Import History ({history.length})</h3>
        </div>

        {history.length === 0 ? (
          <EmptyState
            title="No imports recorded yet in this mode"
            description="Upload Excel or CSV files from the Data Management Center to inspect insertion, update, and rejection logs."
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5">File Name</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Mode</th>
                  <th className="px-3 py-2.5">Import Date</th>
                  <th className="px-3 py-2.5 text-right">Inserted</th>
                  <th className="px-3 py-2.5 text-right">Updated</th>
                  <th className="px-3 py-2.5 text-right">Rejected</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{item.file_name}</td>
                    <td className="px-3 py-2.5 capitalize text-slate-700">{item.category.replace('_', ' ')}</td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">{item.import_mode}</td>
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">{item.created_at}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-emerald-700 tabular-nums">{item.inserted_count}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-blue-700 tabular-nums">{item.updated_count}</td>
                    <td className="px-3 py-2.5 text-right font-semibold text-red-700 tabular-nums">{item.rejected_count}</td>
                    <td className="px-3 py-2.5">
                      <PerformanceIndicator
                        label={
                          item.status === 'Completed'
                            ? 'Attained'
                            : item.status === 'Failed'
                              ? 'Not Attained'
                              : 'Partially Attained'
                        }
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      {item.rejected_rows.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setRejectedModalItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100"
                        >
                          <Eye className="w-3 h-3" />
                          View Errors ({item.rejected_count})
                        </button>
                      ) : (
                        <span className="text-slate-400">All valid</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Saved Backups Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex items-center gap-2">
          <HardDriveDownload className="w-4 h-4 text-purple-600" />
          <h3 className="text-base font-semibold text-slate-900">Available Backups ({backups.length})</h3>
        </div>

        {backups.length === 0 ? (
          <EmptyState
            title="No backups saved yet"
            description="Create a manual snapshot above or use Replace Selected Dataset mode to generate automatic backups."
          />
        ) : (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                <tr>
                  <th className="px-3 py-2.5">Snapshot Label</th>
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5">Summary Counts</th>
                  <th className="px-3 py-2.5">Created By</th>
                  <th className="px-3 py-2.5">Date</th>
                  <th className="px-3 py-2.5">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {backups.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-semibold text-slate-900">{b.label}</td>
                    <td className="px-3 py-2.5 capitalize text-slate-600">{b.category.replace('_', ' ')}</td>
                    <td className="px-3 py-2.5 text-slate-600">
                      Depts: {b.summary.departments ?? 0} · Faculty: {b.summary.faculty ?? 0} · Students: {b.summary.students ?? 0} · Marks: {b.summary.assessment_records ?? 0}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{b.created_by}</td>
                    <td className="px-3 py-2.5 text-slate-500 whitespace-nowrap">{b.created_at}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDownloadBackup(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50"
                        >
                          <Download className="w-3 h-3" />
                          Download
                        </button>
                        <button
                          type="button"
                          onClick={() => setRestoreTarget(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-purple-700 bg-purple-50 border border-purple-200 rounded hover:bg-purple-100"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Restore Confirmation Modal */}
      <Modal
        open={Boolean(restoreTarget)}
        onClose={() => setRestoreTarget(null)}
        title="Confirm Dataset Restore"
        maxWidth="max-w-md"
      >
        {restoreTarget && (
          <div className="space-y-4 text-xs text-slate-700">
            <p>
              Restore active <strong>{dataMode.toUpperCase()}</strong> database to snapshot{' '}
              <strong>"{restoreTarget.label}"</strong> created at {restoreTarget.created_at}?
            </p>
            <p className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800">
              Any changes made in this mode after this snapshot will be replaced by the snapshot state.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmRestore()}
                disabled={restoring}
                className="px-4 py-2 text-xs font-semibold text-white bg-purple-700 hover:bg-purple-800 disabled:opacity-60 rounded-lg"
              >
                {restoring ? 'Restoring...' : 'Confirm Restore'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Rejected Rows Modal */}
      <Modal
        open={Boolean(rejectedModalItem)}
        onClose={() => setRejectedModalItem(null)}
        title={`Rejected Rows — ${rejectedModalItem?.file_name || ''}`}
        maxWidth="max-w-3xl"
      >
        {rejectedModalItem && (
          <div className="space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() =>
                  exportToCSV(
                    `rejected_${rejectedModalItem.category}_${rejectedModalItem.id}.csv`,
                    rejectedModalItem.rejected_rows.map((r) => ({
                      row_number: r.rowNumber,
                      reason: r.reason,
                      ...r.rawData,
                    }))
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg hover:bg-red-100"
              >
                <Download className="w-3.5 h-3.5" />
                Download Rejected CSV
              </button>
            </div>
            <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase text-[10px]">
                  <tr>
                    <th className="px-3 py-2">Row</th>
                    <th className="px-3 py-2">Error Reason</th>
                    <th className="px-3 py-2">Raw Data</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rejectedModalItem.rejected_rows.map((r) => (
                    <tr key={r.rowNumber}>
                      <td className="px-3 py-2 font-mono text-red-600">#{r.rowNumber}</td>
                      <td className="px-3 py-2 text-red-800 font-medium">{r.reason}</td>
                      <td className="px-3 py-2 text-slate-600 truncate max-w-md">{JSON.stringify(r.rawData)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
