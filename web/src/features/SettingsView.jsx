import { useLocation, useNavigate } from 'react-router-dom';
import {
  Box,
  Typography,
  Tabs,
  TabList,
  Tab,
  TabPanel,
  Sheet,
  Divider,
  Button,
  Stack,
  ListItemButton,
  ListItemDecorator,
} from '@mui/joy';
import Person from '@mui/icons-material/Person';
import Home from '@mui/icons-material/Home';
import Palette from '@mui/icons-material/Palette';
import Security from '@mui/icons-material/Security';
import SettingsIcon from '@mui/icons-material/Settings';
import Code from '@mui/icons-material/Code';
import BarChart from '@mui/icons-material/BarChart';
import OpenInNew from '@mui/icons-material/OpenInNew';

import { useHousehold } from '../context/HouseholdContext';
import ProfileSettings from './settings/ProfileSettings';
import ThemeSettings from './settings/ThemeSettings';
import AdminSettings from './settings/AdminSettings';
import SecuritySettings from './settings/SecuritySettings';
import DeveloperSettings from './settings/DeveloperSettings';
import ActivityAnalytics from './settings/ActivityAnalytics';

export default function SettingsView() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryParams = new URLSearchParams(location.search);
  const tabParam = parseInt(queryParams.get('tab')) || 0;

  const { user, household } = useHousehold();
  // Admin Tools is a SYSTEM-admin feature (its /admin/* endpoints require
  // systemRole === 'admin'), so gate on the system role — a first-time
  // registrant also holds the household 'admin' role but not system admin.
  // system_role only exists right after login; checkAuth replaces user with the
  // backend's camelCase systemRole, so accept either to keep the tab visible.
  const isSystemAdmin = (user?.systemRole ?? user?.system_role) === 'admin';

  const handleTabChange = (e, val) => {
    // Prevent non-system-admins from accessing Admin Tools tab
    if (val === 5 && !isSystemAdmin) {
      navigate('?tab=0', { replace: true });
      return;
    }
    navigate(`?tab=${val}`, { replace: true });
  };

  return (
    <Box
      data-testid="settings-view"
      sx={{ flex: 1, width: '100%', mx: 'auto', p: { xs: 1, md: 2 } }}
    >
      <Typography level="h2" sx={{ mb: 4, fontWeight: 'lg' }}>
        Control Center
      </Typography>

      <Tabs
        orientation="vertical"
        value={tabParam}
        onChange={handleTabChange}
        sx={{ bgcolor: 'transparent' }}
      >
        <Sheet
          variant="outlined"
          sx={{
            borderRadius: 'md',
            display: 'flex',
            flexDirection: { xs: 'column', md: 'row' },
            minHeight: 600,
            overflow: 'hidden',
            boxShadow: 'sm',
            width: '100%',
          }}
        >
          {/* Navigation Sidebar */}
          <Box
            sx={{
              width: { xs: '100%', md: 250 },
              bgcolor: 'background.level1',
              borderRight: { md: '1px solid' },
              borderColor: 'divider',
            }}
          >
            <TabList
              variant="plain"
              sx={{
                p: 2,
                gap: 0.5,
                width: '100%',
                '--ListItem-radius': '8px',
                '& .MuiTab-root': {
                  justifyContent: 'flex-start',
                  py: 1.5,
                },
              }}
            >
              <Typography
                level="title-xs"
                sx={{
                  mb: 1,
                  px: 1,
                  color: 'neutral.500',
                  fontWeight: 'bold',
                  letterSpacing: '1px',
                }}
              >
                ACCOUNT
              </Typography>
              <Tab variant="plain" color="neutral">
                <Person sx={{ mr: 2 }} /> Profile
              </Tab>
              <Tab variant="plain" color="neutral">
                <Security sx={{ mr: 2 }} /> Security
              </Tab>

              <Typography
                level="title-xs"
                sx={{
                  mt: 3,
                  mb: 1,
                  px: 1,
                  color: 'neutral.500',
                  fontWeight: 'bold',
                  letterSpacing: '1px',
                }}
              >
                HOUSEHOLD
              </Typography>

              <ListItemButton
                variant="plain"
                color="neutral"
                onClick={() => navigate(`/household/${household?.id}/house/details`)}
                sx={{
                  justifyContent: 'flex-start',
                  py: 1.5,
                  borderRadius: '8px',
                  fontWeight: 'md',
                  fontSize: 'sm',
                }}
              >
                <ListItemDecorator sx={{ color: 'text.secondary' }}>
                  <Home />
                </ListItemDecorator>
                General
              </ListItemButton>

              <ListItemButton
                variant="plain"
                color="neutral"
                onClick={() => navigate(`/household/${household?.id}/house/security`)}
                sx={{
                  justifyContent: 'flex-start',
                  py: 1.5,
                  borderRadius: '8px',
                  fontWeight: 'md',
                  fontSize: 'sm',
                }}
              >
                <ListItemDecorator sx={{ color: 'text.secondary' }}>
                  <Security />
                </ListItemDecorator>
                Security Log
              </ListItemButton>

              <Tab variant="plain" color="neutral">
                <BarChart sx={{ mr: 2 }} /> Engagement
              </Tab>

              <Tab variant="plain" color="neutral">
                <Palette sx={{ mr: 2 }} /> Appearance
              </Tab>

              <Typography
                level="title-xs"
                sx={{
                  mt: 3,
                  mb: 1,
                  px: 1,
                  color: 'neutral.500',
                  fontWeight: 'bold',
                  letterSpacing: '1px',
                }}
              >
                DEVELOPER
              </Typography>
              <Tab variant="plain" color="neutral">
                <Code sx={{ mr: 2 }} /> API & Webhooks
              </Tab>

              {isSystemAdmin && (
                <>
                  <Typography
                    level="title-xs"
                    sx={{
                      mt: 3,
                      mb: 1,
                      px: 1,
                      color: 'neutral.500',
                      fontWeight: 'bold',
                      letterSpacing: '1px',
                    }}
                  >
                    SYSTEM
                  </Typography>
                  <Tab variant="plain" color="neutral">
                    <SettingsIcon sx={{ mr: 2 }} /> Admin Tools
                  </Tab>
                </>
              )}
            </TabList>
          </Box>

          {/* Content Area */}
          <Box
            sx={{ flex: 1, p: { xs: 2, md: 4 }, bgcolor: 'background.surface', overflowY: 'auto' }}
          >
            <TabPanel value={0} sx={{ p: 0 }}>
              <ProfileSettings />
            </TabPanel>
            <TabPanel value={1} sx={{ p: 0 }}>
              <SecuritySettings />
            </TabPanel>
            <TabPanel value={2} sx={{ p: 0 }}>
              <ActivityAnalytics />
            </TabPanel>
            <TabPanel value={3} sx={{ p: 0 }}>
              <ThemeSettings />
            </TabPanel>
            <TabPanel value={4} sx={{ p: 0 }}>
              <DeveloperSettings />
            </TabPanel>
            <TabPanel value={5} sx={{ p: 0 }}>
              {/* System-admin only: the tab label is gated by isSystemAdmin
                  above, but this panel still mounts on a direct ?tab=5 visit.
                  Guard it so a non-system-admin doesn't fire AdminSettings'
                  /admin/* API calls (403), which also trigger an error haptic
                  (navigator.vibrate). */}
              {isSystemAdmin ? (
                <AdminSettings />
              ) : (
                <Stack spacing={2} sx={{ alignItems: 'center', py: 8, textAlign: 'center' }}>
                  <Box
                    sx={{
                      width: 64,
                      height: 64,
                      borderRadius: '50%',
                      bgcolor: 'danger.50',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <SettingsIcon sx={{ fontSize: 32, color: 'danger.500' }} />
                  </Box>
                  <Typography level="title-lg" sx={{ fontWeight: 600 }}>
                    Access Denied
                  </Typography>
                  <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
                    You don't have permission to access Admin Tools. This area is restricted to
                    system administrators.
                  </Typography>
                  <Button
                    variant="soft"
                    color="neutral"
                    onClick={() => navigate('?tab=0', { replace: true })}
                    sx={{ mt: 1 }}
                  >
                    Go to Profile Settings
                  </Button>
                </Stack>
              )}
            </TabPanel>
          </Box>
        </Sheet>
      </Tabs>
    </Box>
  );
}
