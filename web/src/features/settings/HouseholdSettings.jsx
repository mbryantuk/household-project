import { useState } from 'react';
import { Box, Typography, Button, Stack, Sheet, Switch } from '@mui/joy';
import ViewModule from '@mui/icons-material/ViewModule';
import CloudDownload from '@mui/icons-material/CloudDownload';
import DataObject from '@mui/icons-material/DataObject';

import { useHousehold } from '../../context/HouseholdContext';

export default function HouseholdSettings() {
  const { household, onUpdateHousehold, showNotification, user, api } = useHousehold();
  const isAdmin = user?.role === 'admin';

  const [enabledModules, setEnabledModules] = useState(() => {
    try {
      // SECURITY: Use camelCase to match API response (Drizzle ORM maps enabled_modules -> enabledModules)
      return household?.enabledModules
        ? JSON.parse(household.enabledModules)
        : ['pets', 'vehicles', 'meals'];
    } catch {
      return ['pets', 'vehicles', 'meals'];
    }
  });

  const toggleModule = async (module) => {
    if (!isAdmin) return;
    const newModules = enabledModules.includes(module)
      ? enabledModules.filter((m) => m !== module)
      : [...enabledModules, module];

    setEnabledModules(newModules);
    try {
      // SECURITY: Use camelCase to match API expectation
      await onUpdateHousehold({ enabledModules: JSON.stringify(newModules) });
    } catch {
      setEnabledModules(enabledModules);
    }
  };

  const onExportTenant = async () => {
    try {
      showNotification(`Preparing export for "${household.name}"...`, 'neutral');
      const res = await api.get(`/admin/households/${household.id}/export`);
      const filename = res.data.filename;

      const downloadRes = await api.get(`/admin/backups/download/${filename}`, {
        responseType: 'blob',
      });

      const url = window.URL.createObjectURL(downloadRes.data);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      showNotification(`Export complete.`, 'success');
    } catch (err) {
      showNotification(err.response?.data?.error || 'Failed to export tenant.', 'danger');
    }
  };

  const onExportJSONTenant = async () => {
    try {
      showNotification(`Generating JSON export...`, 'neutral');
      const res = await api.get(`/export/${household.id}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      const timestamp = new Date().toISOString().split('T')[0];
      link.setAttribute('download', `hearth-export-hh${household.id}-${timestamp}.json`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      showNotification(`JSON export complete.`, 'success');
    } catch {
      showNotification('Failed to export JSON.', 'danger');
    }
  };

  return (
    <Stack spacing={4} sx={{ maxWidth: 800 }}>
      <Box>
        <Typography level="h4">Household Settings</Typography>
        <Typography level="body-sm">Manage configuration and data for {household?.name}</Typography>
      </Box>

      {/* Modules Section */}
      <Sheet variant="outlined" sx={{ p: 3, borderRadius: 'md', bgcolor: 'background.level1' }}>
        <Typography level="title-md" sx={{ mb: 1 }} startDecorator={<ViewModule color="primary" />}>
          Feature Modules
        </Typography>
        <Typography level="body-xs" color="neutral" sx={{ mb: 3 }}>
          Disabling a module hides its associated data and prevents new entries. Existing data is
          preserved.
        </Typography>
        <Stack spacing={2}>
          {['pets', 'vehicles', 'meals'].map((mod) => (
            <Box
              key={mod}
              sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
            >
              <Box>
                <Typography level="title-sm" textTransform="capitalize">
                  {mod}
                </Typography>
                <Typography level="body-xs" color="neutral">
                  Enable or disable {mod} tracking.
                </Typography>
              </Box>
              <Switch
                checked={enabledModules.includes(mod)}
                onChange={() => toggleModule(mod)}
                disabled={!isAdmin}
              />
            </Box>
          ))}
        </Stack>
      </Sheet>

      {/* Data Management Section */}
      <Sheet variant="outlined" sx={{ p: 3, borderRadius: 'md', bgcolor: 'background.level1' }}>
        <Typography
          level="title-md"
          sx={{ mb: 2 }}
          startDecorator={<CloudDownload color="primary" />}
        >
          Data Management
        </Typography>
        <Typography level="body-xs" color="neutral" sx={{ mb: 3 }}>
          Download a complete copy of your household data.
        </Typography>
        <Stack direction="row" spacing={2}>
          <Button
            variant="outlined"
            color="primary"
            startDecorator={<CloudDownload />}
            onClick={onExportTenant}
            disabled={!isAdmin}
          >
            Export Archive (ZIP)
          </Button>
          <Button
            variant="outlined"
            color="neutral"
            startDecorator={<DataObject />}
            onClick={onExportJSONTenant}
            disabled={!isAdmin}
          >
            Export Data (JSON)
          </Button>
        </Stack>
      </Sheet>

      {/* Debug Section */}
      <Sheet
        variant="outlined"
        sx={{ p: 3, borderRadius: 'md', bgcolor: 'warning.softBg', borderColor: 'warning.200' }}
      >
        <Typography level="title-md" sx={{ mb: 1, color: 'warning.700' }}>
          System Diagnostics
        </Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Box>
            <Typography level="title-sm">Debug Mode</Typography>
            <Typography level="body-xs" color="neutral">
              Enable verbose logging for troubleshooting (Performance impact).
            </Typography>
          </Box>
          <Switch
            checked={household?.debugMode === 1}
            onChange={(e) => onUpdateHousehold({ debugMode: e.target.checked ? 1 : 0 })}
            disabled={!isAdmin}
            color="warning"
          />
        </Box>
      </Sheet>
    </Stack>
  );
}
