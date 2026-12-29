import { useState, useEffect, useMemo } from 'react';
import { useOutletContext, useParams, useNavigate } from 'react-router-dom';
import {
  Box,
  Typography,
  Sheet,
  Table,
  Grid,
  Card,
  Avatar,
  Chip,
  IconButton,
  Input,
  Button,
  CircularProgress,
  Stack,
  Tooltip,
} from '@mui/joy';
import { Edit, Add, Search, Clear, Inventory2 } from '@mui/icons-material';
import { useQueryClient } from '@tanstack/react-query';
import { getEmojiColor } from '../utils/colors';
import GenericObjectView from '../components/objects/GenericObjectView';
import ModuleHeader from '../components/ui/ModuleHeader';
import { useAssets } from '../hooks/useHouseholdData';
import { useKeyboardShortcut } from '../hooks/useKeyboardShortcuts';

export default function AssetsView() {
  const {
    api,
    id: householdId,
    user: currentUser,
    isDark,
    showNotification,
    confirmAction,
  } = useOutletContext();
  const { assetId } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: assets = [], isLoading: loading, isError, error } = useAssets(api, householdId);

  useKeyboardShortcut('n', () => navigate('new'));

  // Sorting & Filtering State
  const [sortConfig, setSortConfig] = useState({ key: 'name', direction: 'asc' });
  const [filterQuery, setFilterQuery] = useState('');

  // Responsive Check
  const [isMobile, setIsMobile] = useState(window.innerWidth < 900);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 900);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const isAdmin = currentUser?.role === 'admin';

  const selectedAsset = useMemo(
    () => assets.find((a) => String(a.id) === String(assetId)),
    [assets, assetId]
  );

  // Derived State: Filtered & Sorted Assets
  const processedAssets = useMemo(
    () =>
      assets
        .filter(
          (a) =>
            // name/category/location are all nullable columns (POST /assets only
            // requires >=1 field), so guard each before calling string methods —
            // an unguarded null crashed the whole page on any filter query.
            (a.name && a.name.toLowerCase().includes(filterQuery.toLowerCase())) ||
            (a.category && a.category.toLowerCase().includes(filterQuery.toLowerCase())) ||
            (a.location && a.location.toLowerCase().includes(filterQuery.toLowerCase()))
        )
        .sort((a, b) => {
          const valA = a[sortConfig.key] || '';
          const valB = b[sortConfig.key] || '';
          if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
          if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
          return 0;
        }),
    [assets, filterQuery, sortConfig]
  );

  const handleSort = (key) => {
    setSortConfig((prev) => ({
      key,
      direction: prev.key === key && prev.direction === 'asc' ? 'desc' : 'asc',
    }));
  };

  const renderSortableHeader = (label, field, width) => (
    <th
      role="button"
      tabIndex={0}
      style={{ width, cursor: 'pointer', userSelect: 'none' }}
      onClick={() => handleSort(field)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleSort(field);
        }
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        {label}
        {sortConfig.key === field && (
          <Typography level="body-xs">{sortConfig.direction === 'asc' ? '▲' : '▼'}</Typography>
        )}
      </Box>
    </th>
  );

  const FIELDS = [
    { name: 'emoji', type: 'emoji' },
    { name: 'name', label: 'Asset Name', required: true, gridSpan: { md: 6 } },
    {
      name: 'category',
      label: 'Category',
      type: 'select',
      options: [
        { value: 'Appliance', label: 'Appliance' },
        { value: 'Electronics', label: 'Electronics' },
        { value: 'Furniture', label: 'Furniture' },
        { value: 'Tool', label: 'Tool' },
        { value: 'Property', label: 'Property / Real Estate' },
        { value: 'Other', label: 'Other' },
      ],
      gridSpan: { md: 6 },
    },

    {
      name: 'insurance_status',
      label: 'Insurance Status',
      type: 'select',
      options: [
        { value: 'insured', label: 'Insured' },
        { value: 'uninsured', label: 'Uninsured' },
        { value: 'self-insured', label: 'Self-Insured' },
      ],
      gridSpan: { md: 6 },
    },

    { name: 'location', label: 'Location', gridSpan: { md: 6 } },
    {
      name: 'sub_location',
      label: 'Sub-location',
      placeholder: 'e.g. Top Drawer, Shelf 2',
      gridSpan: { md: 6 },
    },

    { type: 'header', label: 'Inventory (Item 282)' },
    { name: 'quantity', label: 'In Stock', type: 'number', gridSpan: { xs: 6, md: 3 } },
    {
      name: 'low_stock_threshold',
      label: 'Low Stock Alert At',
      type: 'number',
      gridSpan: { xs: 6, md: 3 },
    },

    { type: 'header', label: 'Financials' },
    {
      name: 'purchase_value',
      label: 'Purchase Value (£)',
      type: 'number',
      step: '0.01',
      gridSpan: { xs: 6, md: 3 },
    },
    {
      name: 'monthly_maintenance_cost',
      label: 'Monthly Maintenance (£)',
      type: 'number',
      step: '0.01',
      gridSpan: { xs: 6, md: 3 },
    },
    { name: 'notes', label: 'Notes', gridSpan: { md: 6 }, isAdvanced: true },
  ];

  const COST_SEGMENTS = [
    { id: 'warranty', label: 'Warranty' },
    { id: 'insurance', label: 'Insurance' },
    { id: 'service', label: 'Service / Maintenance' },
    { id: 'subscription', label: 'Subscription' },
    { id: 'other', label: 'Other' },
  ];

  const invalidateAssets = () =>
    queryClient.invalidateQueries({ queryKey: ['households', householdId, 'assets'] });

  // --- DETAIL VIEW ---
  if (assetId) {
    return (
      <GenericObjectView
        key={assetId}
        type="asset"
        id={assetId}
        householdId={householdId}
        api={api}
        endpoint={`/households/${householdId}/assets`}
        initialData={selectedAsset}
        defaultValues={{
          emoji: '📦',
          category: 'Appliance',
          insurance_status: 'uninsured',
          name: '',
          location: '',
          notes: '',
        }}
        fields={FIELDS}
        costSegments={COST_SEGMENTS}
        onSave={invalidateAssets}
        onDelete={() => {
          invalidateAssets();
          navigate('..');
        }}
        onCancel={() => navigate('..')}
        scope={{ isAdmin, showNotification, confirmAction }}
        title={(data) => (assetId === 'new' ? 'New Asset' : data.name)}
        subtitle={assetId === 'new' ? 'Register a new item.' : 'Manage inventory details.'}
      />
    );
  }

  // --- LIST VIEW ---
  if (loading && assets.length === 0)
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}>
        <CircularProgress />
      </Box>
    );

  return (
    <Box data-testid="assets-view">
      <ModuleHeader
        title="Appliance & Asset Register"
        description="Manage your household inventory and valuables."
        emoji="📦"
        isDark={isDark}
        action={
          <Stack direction="row" spacing={1} alignItems="center">
            <Input
              placeholder="Search assets..."
              startDecorator={<Search />}
              endDecorator={
                filterQuery && (
                  <IconButton
                    variant="plain"
                    size="sm"
                    aria-label="Clear filter"
                    onClick={() => setFilterQuery('')}
                  >
                    <Clear />
                  </IconButton>
                )
              }
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              sx={{ width: { xs: '100%', sm: 200 } }}
            />
            {isAdmin && (
              <Tooltip title="Press 'N' to add new" variant="soft">
                <Button variant="solid" startDecorator={<Add />} onClick={() => navigate('new')}>
                  Add Asset
                </Button>
              </Tooltip>
            )}
          </Stack>
        }
      />
      {isError && (
        <Sheet variant="soft" color="danger" sx={{ p: 2, borderRadius: 'sm', mb: 2 }}>
          <Typography level="body-sm">
            Could not load assets: {error?.message || 'unknown error'}
          </Typography>
        </Sheet>
      )}
      {/* DESKTOP VIEW: Standard Table with Sorting */}
      {!isMobile ? (
        <Sheet variant="outlined" sx={{ borderRadius: 'sm', overflow: 'auto', flexGrow: 1 }}>
          <Table hoverRow stickyHeader>
            <thead>
              <tr>
                <th style={{ width: 60 }}></th>
                {renderSortableHeader('Asset Name', 'name')}
                {renderSortableHeader('Category', 'category', 150)}
                {renderSortableHeader('Location', 'location', 150)}
                {renderSortableHeader('In Stock', 'quantity', 100)}
                {renderSortableHeader('Value', 'purchase_value', 120)}
                {renderSortableHeader('Insurance', 'insurance_status', 140)}
                {isAdmin && <th style={{ textAlign: 'right' }}>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {processedAssets.length === 0 && (
                <tr>
                  <td colSpan={isAdmin ? 8 : 7} style={{ padding: 0 }}>
                    <Stack spacing={2} sx={{ alignItems: 'center', py: 8, textAlign: 'center' }}>
                      <Box
                        sx={{
                          width: 80,
                          height: 80,
                          borderRadius: '50%',
                          bgcolor: 'background.level1',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Inventory2 sx={{ fontSize: 40, color: 'neutral.400' }} />
                      </Box>
                      <Typography level="title-lg" sx={{ fontWeight: 600 }}>
                        No Assets Yet
                      </Typography>
                      <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
                        Keep a record of your household possessions, their value, location, and
                        insurance status.
                      </Typography>
                      {isAdmin && (
                        <Button
                          variant="soft"
                          color="primary"
                          startDecorator={<Add />}
                          onClick={() => navigate('new')}
                          sx={{ mt: 1 }}
                        >
                          Add Your First Asset
                        </Button>
                      )}
                      <Typography level="body-xs" color="neutral" sx={{ mt: 2 }}>
                        💡 Tip: Track high-value items to simplify insurance claims and inventory.
                      </Typography>
                    </Stack>
                  </td>
                </tr>
              )}
              {processedAssets.map((row) => (
                <tr
                  key={row.id}
                  role="button"
                  tabIndex={0}
                  style={{ cursor: 'pointer' }}
                  onClick={() => navigate(`${row.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`${row.id}`);
                    }
                  }}
                >
                  <td>
                    <Avatar
                      size="sm"
                      sx={{ bgcolor: getEmojiColor(row.emoji || row.name[0], isDark) }}
                    >
                      {row.emoji || row.name[0]}
                    </Avatar>
                  </td>
                  <td>
                    <Typography level="body-md" sx={{ fontWeight: 'lg' }}>
                      {row.name}
                    </Typography>
                    {row.purchase_value != null && (
                      <Typography level="body-xs" color="neutral">
                        Purchased £{Number(row.purchase_value).toFixed(2)}
                      </Typography>
                    )}
                  </td>
                  <td>{row.category}</td>
                  <td>
                    {row.location}
                    {row.sub_location && (
                      <Typography level="body-xs" sx={{ opacity: 0.6 }}>
                        {row.sub_location}
                      </Typography>
                    )}
                  </td>
                  <td>
                    <Stack direction="row" spacing={1} alignItems="center">
                      {row.quantity}
                      {row.quantity <= row.low_stock_threshold && row.low_stock_threshold > 0 && (
                        <Chip size="sm" color="danger" variant="solid">
                          LOW
                        </Chip>
                      )}
                    </Stack>
                  </td>
                  <td>£{row.purchase_value}</td>
                  <td>
                    <Chip
                      size="sm"
                      variant="soft"
                      color={
                        row.insurance_status === 'insured'
                          ? 'success'
                          : row.insurance_status === 'self-insured'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {row.insurance_status || 'uninsured'}
                    </Chip>
                  </td>
                  {isAdmin && (
                    <td style={{ textAlign: 'right' }}>
                      <IconButton
                        size="sm"
                        variant="plain"
                        aria-label="Edit"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`${row.id}`);
                        }}
                      >
                        <Edit />
                      </IconButton>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        </Sheet>
      ) : (
        /* MOBILE VIEW: Cards */
        <Grid container spacing={2}>
          {processedAssets.length === 0 && (
            <Grid xs={12}>
              <Stack spacing={2} sx={{ alignItems: 'center', py: 8, textAlign: 'center' }}>
                <Box
                  sx={{
                    width: 80,
                    height: 80,
                    borderRadius: '50%',
                    bgcolor: 'background.level1',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Inventory2 sx={{ fontSize: 40, color: 'neutral.400' }} />
                </Box>
                <Typography level="title-lg" sx={{ fontWeight: 600 }}>
                  No Assets Yet
                </Typography>
                <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
                  Keep a record of your household possessions, their value, location, and insurance
                  status.
                </Typography>
                {isAdmin && (
                  <Button
                    variant="soft"
                    color="primary"
                    startDecorator={<Add />}
                    onClick={() => navigate('new')}
                    sx={{ mt: 1 }}
                  >
                    Add Your First Asset
                  </Button>
                )}
                <Typography level="body-xs" color="neutral" sx={{ mt: 2 }}>
                  💡 Tip: Track high-value items to simplify insurance claims and inventory.
                </Typography>
              </Stack>
            </Grid>
          )}
          {processedAssets.map((a) => (
            <Grid xs={12} key={a.id}>
              <Card
                variant="outlined"
                sx={{ flexDirection: 'row', gap: 2 }}
                onClick={() => navigate(`${a.id}`)}
              >
                <Avatar size="lg" sx={{ bgcolor: getEmojiColor(a.emoji || a.name[0], isDark) }}>
                  {a.emoji || a.name[0]}
                </Avatar>
                <Box sx={{ flexGrow: 1 }}>
                  <Typography level="title-md" sx={{ fontWeight: 'lg' }}>
                    {a.name}
                  </Typography>
                  <Typography level="body-sm">{a.category}</Typography>
                  <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                    <Chip size="sm" variant="outlined">
                      £{a.purchase_value}
                    </Chip>
                    <Chip
                      size="sm"
                      color={a.insurance_status === 'insured' ? 'success' : 'neutral'}
                    >
                      {a.insurance_status || 'uninsured'}
                    </Chip>
                  </Box>
                </Box>
                <IconButton
                  variant="plain"
                  aria-label="Edit asset"
                  onClick={(e) => {
                    e.stopPropagation();
                    navigate(`${a.id}`);
                  }}
                >
                  <Edit />
                </IconButton>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
    </Box>
  );
}
