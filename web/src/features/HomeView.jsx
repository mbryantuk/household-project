import React, { useMemo, useState, useCallback } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import {
  Box,
  Typography,
  Stack,
  Button,
  LinearProgress,
  CircularProgress,
  Avatar,
  Divider,
  Sheet,
  Alert,
  IconButton,
  Dropdown,
  MenuButton,
  Menu,
  MenuItem,
  ListItemDecorator,
} from '@mui/joy';
import { useQuery } from '@tanstack/react-query';
import {
  AccountBalance,
  Event,
  ShoppingBag,
  Add,
  Payments,
  TrendingUp,
  CheckCircle,
  ArrowForward,
  ArrowDropDown,
  CleaningServices,
  WbSunny,
  PushPin,
  Tune,
  Close,
  Lightbulb,
} from '@mui/icons-material';
import { Responsive, WidthProvider } from 'react-grid-layout/legacy';
import DashboardWidget from '../components/DashboardWidget';
import AnalyticsWidget from '../components/widgets/AnalyticsWidget';
import UtilityHealthWidget from '../components/widgets/UtilityHealthWidget';
import MessageBoardWidget from '../components/widgets/MessageBoardWidget';
import { useFinanceSummary } from '../hooks/useFinanceData';
import { useFeatureFlag } from '../hooks/useFeatureFlag';
import { getRelativeTime } from '../utils/date';
import { prefetchComponent } from '../utils/prefetch';
import { currencySymbol } from '../utils/currency';
import {
  Modal,
  ModalDialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControl,
  FormLabel,
  Switch,
  Chip,
} from '@mui/joy';

const ResponsiveGridLayout = WidthProvider(Responsive);

const yesterday = new Date(Date.now() - 86400000);

const Sparkline = ({ color = '#22c55e', height = 40 }) => (
  <svg
    viewBox="0 0 100 100"
    preserveAspectRatio="none"
    style={{ width: '100%', height, overflow: 'visible' }}
  >
    <polyline
      points="0,80 20,60 40,70 60,30 80,40 100,10"
      fill="none"
      stroke={color}
      strokeWidth="3"
      vectorEffect="non-scaling-stroke"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

export default function HomeView() {
  const navigate = useNavigate();
  const { household, user, members = [], vehicles = [], api, onUpdateProfile } = useOutletContext();
  const { data: financeSummary, isLoading: financeLoading } = useFinanceSummary(api, household?.id);

  const initialLayouts = useMemo(() => {
    try {
      return user?.dashboardLayout
        ? JSON.parse(user.dashboardLayout)
        : {
            lg: [
              { i: 'wealth', x: 0, y: 0, w: 4, h: 2 },
              { i: 'budget', x: 4, y: 0, w: 4, h: 2 },
              { i: 'outlook', x: 8, y: 0, w: 4, h: 2 },
              { i: 'analytics', x: 0, y: 2, w: 12, h: 3 },
              { i: 'activity', x: 0, y: 5, w: 6, h: 4 },
              { i: 'tasks', x: 6, y: 5, w: 6, h: 4 },
              { i: 'board', x: 0, y: 9, w: 12, h: 3 },
            ],
          };
    } catch {
      return { lg: [] };
    }
  }, [user?.dashboardLayout]);

  const [layouts, setLayouts] = useState(initialLayouts);
  const [widgetSettingsOpen, setWidgetSettingsOpen] = useState(false);
  const [hiddenWidgets, setHiddenWidgets] = useState(() => {
    try {
      const saved = user?.dashboardLayout ? JSON.parse(user.dashboardLayout) : null;
      return saved?.hiddenWidgets || [];
    } catch {
      return [];
    }
  });

  const handleLayoutChange = (currentLayout, allLayouts) => {
    const newLayout = { ...allLayouts, hiddenWidgets };
    setLayouts(newLayout);
    onUpdateProfile({ dashboardLayout: JSON.stringify(newLayout) });
  };

  const toggleWidget = useCallback((widgetId) => {
    setHiddenWidgets((prev) => {
      const next = prev.includes(widgetId)
        ? prev.filter((id) => id !== widgetId)
        : [...prev, widgetId];
      return next;
    });
  }, []);

  const saveWidgetSettings = useCallback(() => {
    const newLayout = { ...layouts, hiddenWidgets };
    setLayouts(newLayout);
    onUpdateProfile({ dashboardLayout: JSON.stringify(newLayout) });
    setWidgetSettingsOpen(false);
  }, [layouts, hiddenWidgets, onUpdateProfile]);

  const resetWidgetSettings = useCallback(() => {
    setHiddenWidgets([]);
    const defaultLayout = {
      lg: [
        { i: 'wealth', x: 0, y: 0, w: 4, h: 2 },
        { i: 'budget', x: 4, y: 0, w: 4, h: 2 },
        { i: 'outlook', x: 8, y: 0, w: 4, h: 2 },
        { i: 'analytics', x: 0, y: 2, w: 12, h: 3 },
        { i: 'activity', x: 0, y: 5, w: 6, h: 4 },
        { i: 'tasks', x: 6, y: 5, w: 6, h: 4 },
        { i: 'board', x: 0, y: 9, w: 12, h: 3 },
      ],
      hiddenWidgets: [],
    };
    setLayouts(defaultLayout);
    onUpdateProfile({ dashboardLayout: JSON.stringify(defaultLayout) });
    setWidgetSettingsOpen(false);
  }, [onUpdateProfile]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const showUtilityWidget = useFeatureFlag('enable-utility-health');

  // Item 2: smart recommendations — surface missing setup as dismissible hints.
  const { data: recCounts } = useQuery({
    queryKey: ['households', household?.id, 'dashboard-recommendations'],
    queryFn: async () => {
      const [choresRes, incomeRes] = await Promise.all([
        api.get(`/households/${household?.id}/chores`).catch(() => ({ data: [] })),
        api.get(`/households/${household?.id}/finance/income`).catch(() => ({ data: [] })),
      ]);
      return {
        chores: Array.isArray(choresRes.data) ? choresRes.data.length : 0,
        income: Array.isArray(incomeRes.data) ? incomeRes.data.length : 0,
      };
    },
    enabled: !!household?.id && !!api,
    staleTime: 1000 * 60 * 10,
  });

  const [dismissedRecs, setDismissedRecs] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('dashboard-recommendations-dismissed') || '[]');
    } catch {
      return [];
    }
  });
  const dismissRec = useCallback((id) => {
    setDismissedRecs((prev) => {
      const next = [...prev, id];
      try {
        localStorage.setItem('dashboard-recommendations-dismissed', JSON.stringify(next));
      } catch {
        /* storage unavailable — dismiss for this session only */
      }
      return next;
    });
  }, []);

  const recommendations = useMemo(() => {
    const recs = [];
    if (recCounts && recCounts.income === 0) {
      recs.push({
        id: 'no-income',
        color: 'warning',
        text: "You haven't set up income yet — add salary or other income streams to unlock budget insights and projections.",
        cta: 'Add income',
        to: '../finance?tab=income',
      });
    }
    if (recCounts && recCounts.chores === 0) {
      recs.push({
        id: 'no-chores',
        color: 'primary',
        text: 'No chores yet — set up recurring tasks to keep the house running and track who does what.',
        cta: 'Add chores',
        to: '../chores',
      });
    }
    return recs.filter((r) => !dismissedRecs.includes(r.id));
  }, [recCounts, dismissedRecs]);

  const widgets = {
    wealth: (
      <DashboardWidget
        title="Wealth Tracking"
        icon={TrendingUp}
        color="success"
        loading={financeLoading}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Box>
            <Typography level="h2">
              {currencySymbol(household?.currency)}
              {financeSummary?.netWorth?.toLocaleString() || '0.00'}
            </Typography>
            <Typography
              level="body-xs"
              color="success"
              sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
            >
              <TrendingUp fontSize="inherit" /> +2.4% this month
            </Typography>
          </Box>
          <Box sx={{ height: 60, width: '100%', opacity: 0.8 }}>
            <Sparkline color="var(--joy-palette-success-main)" />
          </Box>
        </Stack>
      </DashboardWidget>
    ),
    budget: (
      <DashboardWidget
        title="Budget Health"
        icon={AccountBalance}
        color="warning"
        loading={financeLoading}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <Box>
              <Typography level="body-sm" color="neutral">
                Monthly Spend
              </Typography>
              <Typography level="h3">
                {currencySymbol(household?.currency)}
                {Math.abs(financeSummary?.spending || 0).toLocaleString()}
              </Typography>
            </Box>
            <Typography level="body-sm" color="neutral">
              of {currencySymbol(household?.currency)}
              {(financeSummary?.monthlyIncome || 2000).toLocaleString()}
            </Typography>
          </Box>
          <Box>
            <LinearProgress
              determinate
              value={Math.min(
                (Math.abs(financeSummary?.spending || 0) / (financeSummary?.monthlyIncome || 1)) *
                  100,
                100
              )}
              color="warning"
              thickness={8}
              sx={{ borderRadius: 'xl', bgcolor: 'background.level2' }}
            />
            <Typography level="body-xs" sx={{ mt: 1, textAlign: 'right' }}>
              {100 -
                Math.min(
                  Math.round(
                    (Math.abs(financeSummary?.spending || 0) /
                      (financeSummary?.monthlyIncome || 1)) *
                      100
                  ),
                  100
                )}
              % remaining
            </Typography>
          </Box>
        </Stack>
      </DashboardWidget>
    ),
    outlook: (
      <DashboardWidget title="Today's Outlook" icon={WbSunny} color="warning">
        <Stack
          spacing={2}
          alignItems="center"
          justifyContent="center"
          sx={{ height: '100%', py: 1 }}
        >
          <WbSunny sx={{ fontSize: '2.5rem', color: 'warning.main', opacity: 0.8 }} />
          <Box sx={{ textAlign: 'center' }}>
            <Typography level="h3">14°C</Typography>
            <Typography level="body-sm">Partly Cloudy</Typography>
          </Box>
          <Divider sx={{ width: '80%' }} />
          <Stack direction="row" spacing={2} justifyContent="center" sx={{ width: '100%' }}>
            <Box sx={{ textAlign: 'center' }}>
              <Typography level="title-sm">{members.length}</Typography>
              <Typography level="body-xs">People</Typography>
            </Box>
            <Box sx={{ textAlign: 'center' }}>
              <Typography level="title-sm">{vehicles.length}</Typography>
              <Typography level="body-xs">Vehicles</Typography>
            </Box>
          </Stack>
        </Stack>
      </DashboardWidget>
    ),
    activity: (
      <DashboardWidget title="Recent Activity" icon={Event} color="info">
        <Stack spacing={0} divider={<Divider />}>
          <Box sx={{ display: 'flex', gap: 2, py: 1.5, alignItems: 'center' }}>
            <Avatar size="sm" color="success">
              <CheckCircle fontSize="small" />
            </Avatar>
            <Box sx={{ flexGrow: 1 }}>
              <Typography level="title-sm">Rent Paid</Typography>
              <Typography level="body-xs">Finance • {getRelativeTime(yesterday)}</Typography>
            </Box>
            <Typography level="body-sm" fontWeight="bold">
              -{currencySymbol(household?.currency)}1,200
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 2, py: 1.5, alignItems: 'center' }}>
            <Avatar size="sm" color="primary">
              <ShoppingBag fontSize="small" />
            </Avatar>
            <Box sx={{ flexGrow: 1 }}>
              <Typography level="title-sm">Weekly Shop</Typography>
              <Typography level="body-xs">Groceries • 2 days ago</Typography>
            </Box>
            <Typography level="body-sm" fontWeight="bold">
              12 items
            </Typography>
          </Box>
        </Stack>
        <Button
          variant="plain"
          size="sm"
          endDecorator={<ArrowForward />}
          sx={{ mt: 1, width: '100%' }}
          onClick={() => navigate('../house/notifications')}
        >
          View All Activity
        </Button>
      </DashboardWidget>
    ),
    tasks: (
      <DashboardWidget title="Urgent Tasks" icon={CleaningServices} color="danger">
        <Sheet
          variant="soft"
          color="neutral"
          sx={{ borderRadius: 'md', p: 2, display: 'flex', alignItems: 'center', gap: 2, mb: 2 }}
        >
          <CircularProgress determinate value={75} size="lg" color="success">
            75%
          </CircularProgress>
          <Box>
            <Typography level="title-md">You're doing great!</Typography>
            <Typography level="body-sm">3 of 4 daily tasks completed.</Typography>
          </Box>
        </Sheet>
        <Stack spacing={1}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, p: 1 }}>
            <Avatar size="sm">🗑️</Avatar>
            <Typography
              level="body-sm"
              sx={{ flexGrow: 1, textDecoration: 'line-through', opacity: 0.6 }}
            >
              Take out bins
            </Typography>
            <CheckCircle color="success" fontSize="small" />
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, p: 1 }}>
            <Avatar size="sm">🪴</Avatar>
            <Typography level="body-sm" sx={{ flexGrow: 1 }}>
              Water plants
            </Typography>
            <Button size="sm" variant="outlined" color="neutral">
              Done
            </Button>
          </Box>
        </Stack>
      </DashboardWidget>
    ),
    analytics: <AnalyticsWidget household={household} api={api} />,
    utilities: showUtilityWidget ? (
      <UtilityHealthWidget
        api={api}
        householdId={household?.id}
        currency={currencySymbol(household?.currency)}
      />
    ) : null,
    board: (
      <DashboardWidget title="Household Board" icon={PushPin} color="primary">
        <MessageBoardWidget api={api} householdId={household?.id} />
      </DashboardWidget>
    ),
  };

  return (
    <Box sx={{ width: '100%', maxWidth: 1600, mx: 'auto', pb: 10 }} data-testid="dashboard-view">
      <Box
        sx={{
          mb: 4,
          display: 'flex',
          flexDirection: { xs: 'column', md: 'row' },
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
        }}
      >
        <Box>
          <Typography
            level="h1"
            data-testid="greeting-text"
            sx={{
              fontSize: { xs: '2rem', md: '3.25rem' },
              mb: 0.5,
              background:
                'linear-gradient(45deg, var(--joy-palette-primary-main), var(--joy-palette-primary-400))',
              WebkitBackgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
            }}
          >
            {greeting}, {user?.firstName || 'Friend'}
          </Typography>
          <Typography level="body-md" color="neutral">
            {new Date().toLocaleDateString('en-GB', {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}{' '}
            • {household?.name}
          </Typography>
        </Box>
        <Stack direction="row" spacing={1}>
          <Button
            variant="plain"
            color="neutral"
            startDecorator={<Tune />}
            onClick={() => setWidgetSettingsOpen(true)}
          >
            Customize
          </Button>
          <Dropdown>
            <MenuButton
              variant="solid"
              color="primary"
              startDecorator={<Add />}
              endDecorator={<ArrowDropDown />}
            >
              Quick Add
            </MenuButton>
            <Menu placement="bottom-end">
              <MenuItem
                onClick={() => {
                  prefetchComponent(() => import('../features/ShoppingListView'));
                  navigate('../shopping');
                }}
              >
                <ListItemDecorator>
                  <ShoppingBag />
                </ListItemDecorator>
                Add Item
              </MenuItem>
              <MenuItem
                onClick={() => {
                  prefetchComponent(() => import('../features/FinanceView'));
                  navigate('../finance');
                }}
              >
                <ListItemDecorator>
                  <Payments />
                </ListItemDecorator>
                Log Expense
              </MenuItem>
              <MenuItem
                onClick={() => {
                  prefetchComponent(() => import('../features/ChoresView'));
                  navigate('../chores');
                }}
              >
                <ListItemDecorator>
                  <CheckCircle />
                </ListItemDecorator>
                Add Chore
              </MenuItem>
              <MenuItem
                onClick={() => {
                  prefetchComponent(() => import('../features/CalendarView'));
                  navigate('../calendar');
                }}
              >
                <ListItemDecorator>
                  <Event />
                </ListItemDecorator>
                Add Event
              </MenuItem>
            </Menu>
          </Dropdown>
        </Stack>
      </Box>

      {recommendations.length > 0 && (
        <Stack spacing={1} sx={{ mb: 3 }}>
          {recommendations.map((rec) => (
            <Alert
              key={rec.id}
              color={rec.color}
              variant="soft"
              startDecorator={<Lightbulb />}
              endDecorator={
                <Stack direction="row" spacing={0.5} alignItems="center">
                  <Button
                    size="sm"
                    color={rec.color}
                    variant="soft"
                    onClick={() => navigate(rec.to)}
                  >
                    {rec.cta}
                  </Button>
                  <IconButton
                    size="sm"
                    variant="plain"
                    color="neutral"
                    aria-label="Dismiss recommendation"
                    onClick={() => dismissRec(rec.id)}
                  >
                    <Close fontSize="small" />
                  </IconButton>
                </Stack>
              }
              sx={{ alignItems: 'center' }}
            >
              {rec.text}
            </Alert>
          ))}
        </Stack>
      )}

      <ResponsiveGridLayout
        className="layout"
        layouts={layouts}
        breakpoints={{ lg: 1200, md: 996, sm: 768, xs: 480, xxs: 0 }}
        cols={{ lg: 12, md: 10, sm: 6, xs: 4, xxs: 2 }}
        rowHeight={100}
        draggableHandle=".widget-drag-handle"
        onLayoutChange={handleLayoutChange}
      >
        {Object.keys(widgets)
          .filter((key) => !hiddenWidgets.includes(key))
          .map((key) => (
            <div key={key}>{widgets[key]}</div>
          ))}
      </ResponsiveGridLayout>

      {/* Widget Customization Modal */}
      <Modal open={widgetSettingsOpen} onClose={() => setWidgetSettingsOpen(false)}>
        <ModalDialog sx={{ maxWidth: 500, width: '100%' }}>
          <DialogTitle>Customize Dashboard</DialogTitle>
          <DialogContent>
            <Typography level="body-sm" color="neutral" sx={{ mb: 2 }}>
              Toggle widgets on or off. Hidden widgets will not appear on your dashboard.
            </Typography>
            <Stack spacing={1}>
              {Object.keys(widgets).map((key) => (
                <Box
                  key={key}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    py: 1,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Typography level="title-sm">
                      {key === 'wealth' && 'Wealth Tracking'}
                      {key === 'budget' && 'Budget Health'}
                      {key === 'outlook' && "Today's Outlook"}
                      {key === 'analytics' && 'Advanced Analytics'}
                      {key === 'activity' && 'Recent Activity'}
                      {key === 'tasks' && 'Urgent Tasks'}
                      {key === 'board' && 'Household Board'}
                      {key === 'utilities' && 'Utility Health'}
                    </Typography>
                    {hiddenWidgets.includes(key) && (
                      <Chip size="sm" variant="soft" color="neutral">
                        Hidden
                      </Chip>
                    )}
                  </Box>
                  <Switch
                    checked={!hiddenWidgets.includes(key)}
                    onChange={() => toggleWidget(key)}
                  />
                </Box>
              ))}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button variant="plain" color="neutral" onClick={resetWidgetSettings}>
              Reset to Default
            </Button>
            <Button variant="plain" color="neutral" onClick={() => setWidgetSettingsOpen(false)}>
              Cancel
            </Button>
            <Button variant="solid" onClick={saveWidgetSettings}>
              Save
            </Button>
          </DialogActions>
        </ModalDialog>
      </Modal>
    </Box>
  );
}
