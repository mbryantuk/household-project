import React, { useState, useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Box,
  Typography,
  Sheet,
  Button,
  Input,
  IconButton,
  Checkbox,
  Stack,
  LinearProgress,
  Chip,
  Select,
  Option,
  Grid,
  Card,
} from '@mui/joy';
import {
  Add,
  Delete,
  Calculate,
  FileUpload,
  ArrowBack,
  ArrowForward,
  ContentCopy,
  Remove,
  Lightbulb,
  ShoppingBag,
  Share,
} from '@mui/icons-material';
import { format, startOfWeek, addWeeks, subWeeks } from 'date-fns';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import ReceiptImporter from './shopping/components/ReceiptImporter';
import ShoppingSchedules from './shopping/components/ShoppingSchedules';
import ShoppingTrends from './shopping/components/ShoppingTrends';
import BarcodeScanner from './shopping/components/BarcodeScanner';
import ModuleHeader from '../components/ui/ModuleHeader';
import PullToRefresh from '../components/ui/PullToRefresh';
import SwipeableListItem from '../components/ui/SwipeableListItem';
import { useShoppingList } from '../hooks/useHouseholdData';
import { useShoppingMutations } from './shopping/hooks';
import haptics from '../utils/haptics';
import { triggerConfetti } from '../utils/fx';

const formatCurrency = (val) => {
  const num = parseFloat(val) || 0;
  return num.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
};

const formatDate = (date) => format(date, 'yyyy-MM-dd');

export default function ShoppingListView() {
  const { t } = useTranslation();
  const { api, household, showNotification, confirmAction, showUndoableNotification } =
    useOutletContext();
  const householdId = household?.id;
  const queryClient = useQueryClient();

  const [currentWeekStart, setCurrentWeekStart] = useState(
    startOfWeek(new Date(), { weekStartsOn: 1 })
  );

  const [newItemName, setNewItemName] = useState('');
  const [newItemCost, setNewItemCost] = useState('');
  const [newItemQty, setNewItemQty] = useState('1');
  const [newItemCat, setNewItemCat] = useState('general');
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [barcodeScannerOpen, setBarcodeScannerOpen] = useState(false);
  const [lastAddedId, setLastAddedId] = useState(null);

  // Budget State
  const budgetLimit = useMemo(() => {
    const saved = localStorage.getItem(`shopping_budget_${householdId}`);
    return saved ? parseFloat(saved) : 150.0;
  }, [householdId]);

  const weekStr = formatDate(currentWeekStart);
  const {
    data: items = [],
    refetch,
    isError: listError,
    error: listErr,
  } = useShoppingList(api, householdId, weekStr);

  const { data: suggestions = [] } = useQuery({
    queryKey: ['households', householdId, 'shopping-suggestions'],
    queryFn: () =>
      api.get(`/households/${householdId}/shopping-list/suggestions`).then((res) => res.data || []),
    enabled: !!householdId,
  });

  // Item 118: Optimistic UI Mutations
  const mutations = useShoppingMutations(api, householdId, weekStr);

  const handleAddItem = async (e) => {
    e.preventDefault();
    if (!newItemName.trim()) return;

    const exists = items.find(
      (i) => i.name.toLowerCase() === newItemName.trim().toLowerCase() && !i.is_checked
    );
    if (exists) {
      showNotification(`"${newItemName}" is already on your list.`, 'warning');
      return;
    }

    mutations.addItem.mutate(
      {
        name: newItemName,
        estimated_cost: parseFloat(newItemCost) || 0,
        quantity: newItemQty,
        category: newItemCat,
      },
      {
        onSuccess: (data) => {
          setNewItemName('');
          setNewItemCost('');
          setNewItemQty('1');
          const newItemId = data.data?.id || data.id;
          if (newItemId) {
            setLastAddedId(newItemId);
            setTimeout(() => setLastAddedId(null), 2000);
          }
          showNotification('Item added', 'success');
        },
        onError: () => {
          showNotification('Failed to add item', 'danger');
        },
      }
    );
  };

  const handleCopyPrev = async () => {
    const prevWeek = formatDate(subWeeks(currentWeekStart, 1));
    const targetWeek = weekStr;

    confirmAction('Copy Week', `Copy items from last week (${prevWeek})?`, async () => {
      try {
        const res = await api.post(`/households/${householdId}/shopping-list/copy-previous`, {
          target_week: targetWeek,
          previous_week: prevWeek,
        });
        showNotification(`Copied ${res.data.copiedCount} items`, 'success');
        queryClient.invalidateQueries({
          queryKey: ['households', householdId, 'shopping-list', targetWeek],
        });
      } catch {
        showNotification('Failed to copy items', 'danger');
      }
    });
  };

  // Item 34: share the list by copying it as plain text (paste into any
  // messaging app). Household members already see the same list live.
  const handleShareList = async () => {
    if (!items.length) {
      showNotification('Nothing to share — the list is empty', 'warning');
      return;
    }
    const lines = items.map(
      (item) =>
        `${item.is_checked ? '✅' : '•'} ${item.name}${item.quantity ? ` ×${item.quantity}` : ''}`
    );
    const text = [
      `🛒 Shopping list — w/c ${format(currentWeekStart, 'do MMM yyyy')}`,
      '',
      ...lines,
      '',
      `${items.filter((i) => !i.is_checked).length} of ${items.length} items remaining`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      showNotification('List copied to clipboard — paste it anywhere to share', 'success');
    } catch {
      showNotification('Could not copy to clipboard', 'danger');
    }
  };

  const handleToggle = (item) => {
    haptics.selection();
    mutations.toggleItem.mutate(item);
  };

  const handleDelete = (id) => {
    confirmAction('Delete Item', 'Are you sure?', () => {
      mutations.deleteItem.mutate(id);
    });
  };

  const handleClearCompleted = () => {
    const itemsToClear = items.filter((i) => i.is_checked);
    if (itemsToClear.length === 0) return;

    // 1. Snapshot for rollback
    const previousItems = queryClient.getQueryData([
      'households',
      householdId,
      'shopping-list',
      weekStr,
    ]);

    // 2. Optimistic hide
    queryClient.setQueryData(['households', householdId, 'shopping-list', weekStr], (old) =>
      old.filter((i) => !i.is_checked)
    );

    let undone = false;
    const timer = setTimeout(() => {
      if (!undone) {
        mutations.clearCompleted.mutate(null, {
          onSuccess: () => {
            triggerConfetti();
            showNotification('Cleared completed items', 'success');
          },
        });
      }
    }, 5000);

    showUndoableNotification(`Cleared ${itemsToClear.length} items`, () => {
      undone = true;
      clearTimeout(timer);
      queryClient.setQueryData(
        ['households', householdId, 'shopping-list', weekStr],
        previousItems
      );
      showNotification('Action undone', 'neutral');
    });
  };

  const handleSelectAll = (checked) => {
    const actions = items.map((item) => ({
      type: 'update',
      id: item.id,
      data: { is_checked: checked ? 1 : 0 },
    }));
    // Item 108: Use bulk endpoint
    api
      .post(`/households/${householdId}/shopping-list/bulk`, { actions })
      .then(() => {
        queryClient.invalidateQueries({
          queryKey: ['households', householdId, 'shopping-list', weekStr],
        });
      })
      .catch(() => {
        showNotification('Failed to update items', 'danger');
      });
  };

  const stats = useMemo(() => {
    const total = items.reduce((sum, i) => sum + (i.estimated_cost || 0), 0);
    const checkedCount = items.filter((i) => i.is_checked).length;
    const progress = Math.min(100, (total / (budgetLimit || 1)) * 100);
    const completionPercent = items.length > 0 ? (checkedCount / items.length) * 100 : 0;
    return { total, checkedCount, progress, completionPercent };
  }, [items, budgetLimit]);

  const handleBarcodeScan = (code) => {
    setBarcodeScannerOpen(false);
    setNewItemName(`Barcode: ${code}`);
    showNotification(`Scanned ${code}. Fetching product info...`, 'info');
    // Future: Call a UPC API to get the real name
  };

  return (
    <PullToRefresh onRefresh={() => refetch()}>
      <Box data-testid="shopping-view" sx={{ width: '100%', mx: 'auto', pb: 10 }}>
        {barcodeScannerOpen && (
          <BarcodeScanner onScan={handleBarcodeScan} onClose={() => setBarcodeScannerOpen(false)} />
        )}
        <ModuleHeader
          title={t('nav.groceries')}
          titleTestId="shopping-heading"
          description="Manage your weekly shopping list and track spending trends."
          emoji="🛒"
          chips={[
            { label: `w/c ${format(currentWeekStart, 'do MMM')}`, color: 'primary' },
            { label: `${items.length} ${t('nav.groceries')}`, color: 'neutral' },
          ]}
          action={
            <Stack direction="row" spacing={1}>
              <Button
                variant="soft"
                color="neutral"
                startDecorator={<Share />}
                onClick={handleShareList}
                sx={{ display: { xs: 'none', md: 'inline-flex' } }}
              >
                Share
              </Button>
              <Button
                variant="soft"
                color="neutral"
                startDecorator={<ContentCopy />}
                onClick={handleCopyPrev}
                sx={{ display: { xs: 'none', md: 'inline-flex' } }}
              >
                Copy Last Week
              </Button>
              <Sheet
                variant="outlined"
                sx={{
                  px: 1,
                  py: 0.5,
                  borderRadius: 'md',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                }}
              >
                <IconButton
                  size="sm"
                  aria-label="Previous week"
                  onClick={() => setCurrentWeekStart(subWeeks(currentWeekStart, 1))}
                >
                  <ArrowBack />
                </IconButton>
                <IconButton
                  size="sm"
                  aria-label="Next week"
                  onClick={() => setCurrentWeekStart(addWeeks(currentWeekStart, 1))}
                >
                  <ArrowForward />
                </IconButton>
              </Sheet>
            </Stack>
          }
        />

        <Grid container spacing={3}>
          {/* Main List */}
          <Grid xs={12} md={8}>
            {suggestions.length > 0 && (
              <Box sx={{ mb: 3 }}>
                <Typography
                  level="title-sm"
                  startDecorator={<Lightbulb color="warning" />}
                  sx={{ mb: 1.5 }}
                >
                  Suggested for you
                </Typography>
                <Box
                  sx={{
                    display: 'flex',
                    gap: 2,
                    overflowX: 'auto',
                    pb: 1,
                    '&::-webkit-scrollbar': { height: 6 },
                    '&::-webkit-scrollbar-thumb': {
                      borderRadius: 10,
                      bgcolor: 'background.level3',
                    },
                  }}
                >
                  {suggestions.map((s) => (
                    <Card
                      key={s.name}
                      variant="soft"
                      size="sm"
                      sx={{ minWidth: 180, flexShrink: 0 }}
                    >
                      <Typography level="title-sm">{s.name}</Typography>
                      <Typography level="body-xs" sx={{ mb: 1.5 }}>
                        {s.reason}
                      </Typography>
                      <Button
                        size="sm"
                        variant="solid"
                        color="success"
                        startDecorator={<Add />}
                        onClick={() => {
                          mutations.addItem.mutate({
                            name: s.name,
                            category: s.category,
                            quantity: '1',
                          });
                          queryClient.setQueryData(
                            ['households', householdId, 'shopping-suggestions'],
                            (old) => old.filter((i) => i.name !== s.name)
                          );
                        }}
                      >
                        Add
                      </Button>
                    </Card>
                  ))}
                </Box>
              </Box>
            )}

            <Sheet variant="outlined" sx={{ p: 2, borderRadius: 'md', mb: 3 }}>
              <form onSubmit={handleAddItem}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <Input
                    placeholder="Add item..."
                    required
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    sx={{ flexGrow: 1 }}
                  />
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <IconButton
                      size="sm"
                      variant="outlined"
                      aria-label="Decrease quantity"
                      onClick={() =>
                        setNewItemQty((q) => Math.max(1, (parseInt(q) || 1) - 1).toString())
                      }
                    >
                      <Remove />
                    </IconButton>
                    <Input
                      placeholder="Qty"
                      sx={{ width: 50, '& input': { textAlign: 'center' } }}
                      value={newItemQty}
                      onChange={(e) => setNewItemQty(e.target.value)}
                      slotProps={{ input: { inputMode: 'decimal', min: '1' } }}
                    />
                    <IconButton
                      size="sm"
                      variant="outlined"
                      aria-label="Increase quantity"
                      onClick={() => setNewItemQty((q) => ((parseInt(q) || 1) + 1).toString())}
                    >
                      <Add />
                    </IconButton>
                  </Box>
                  <Select
                    value={newItemCat}
                    onChange={(_e, v) => setNewItemCat(v)}
                    sx={{ width: 120 }}
                  >
                    <Option value="general">General</Option>
                    <Option value="produce">Produce</Option>
                    <Option value="dairy">Dairy</Option>
                    <Option value="meat">Meat</Option>
                    <Option value="household">Household</Option>
                  </Select>
                  <Input
                    placeholder="£"
                    type="number"
                    step="0.01"
                    min="0"
                    sx={{ width: 80 }}
                    value={newItemCost}
                    onChange={(e) => setNewItemCost(e.target.value)}
                    slotProps={{ input: { inputMode: 'decimal' } }}
                  />
                  <Button type="submit" loading={mutations.addItem.isPending} aria-label="Add item">
                    <Add />
                  </Button>
                  <IconButton
                    variant="soft"
                    color="primary"
                    aria-label="Scan barcode"
                    onClick={() => setBarcodeScannerOpen(true)}
                    sx={{ display: { xs: 'flex', md: 'none' } }}
                  >
                    <Box component="span" sx={{ fontSize: '1.2rem' }}>
                      📷
                    </Box>
                  </IconButton>
                </Stack>
              </form>
            </Sheet>

            <Stack spacing={1}>
              {items.length > 0 && (
                <Box sx={{ px: 1.5, py: 1, display: 'flex', alignItems: 'center', gap: 2 }}>
                  <Checkbox
                    size="sm"
                    checked={items.length > 0 && items.every((i) => i.is_checked)}
                    indeterminate={
                      items.some((i) => i.is_checked) && !items.every((i) => i.is_checked)
                    }
                    onChange={(e) => handleSelectAll(e.target.checked)}
                  />
                  <Typography level="body-xs" fontWeight="bold">
                    {items.every((i) => i.is_checked) ? 'DESELECT ALL' : 'SELECT ALL'}
                  </Typography>
                </Box>
              )}
              {items.map((item) => (
                <SwipeableListItem
                  key={item.id}
                  onSwipeRight={() => handleToggle(item)}
                  onSwipeLeft={() => handleDelete(item.id)}
                >
                  <Sheet
                    variant={item.is_checked ? 'soft' : 'outlined'}
                    sx={{
                      p: 1.5,
                      minHeight: 64, // Item 178: Better touch targets (min 44px)
                      borderRadius: 'md',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      opacity: item.is_checked ? 0.6 : 1,
                      transition: 'all 0.2s',
                      ...(lastAddedId === item.id && {
                        animation: 'flash 2s ease-out',
                        '@keyframes flash': {
                          '0%': { bgcolor: 'primary.softBg' },
                          '100%': { bgcolor: 'transparent' },
                        },
                      }),
                    }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexGrow: 1 }}>
                      <Checkbox
                        checked={!!item.is_checked}
                        onChange={() => handleToggle(item)}
                        color="success"
                        sx={{ '--Checkbox-size': '24px' }} // Enhanced touch target
                        disabled={
                          mutations.toggleItem.isPending &&
                          mutations.toggleItem.variables?.id === item.id
                        }
                      />
                      <Box
                        role="button"
                        tabIndex={0}
                        sx={{ flexGrow: 1, cursor: 'pointer' }}
                        onClick={() => handleToggle(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            handleToggle(item);
                          }
                        }}
                      >
                        <Typography
                          level="title-sm"
                          sx={{ textDecoration: item.is_checked ? 'line-through' : 'none' }}
                        >
                          {item.name}
                          {item.id.toString().startsWith('temp-') && (
                            <Chip
                              size="sm"
                              variant="soft"
                              color="warning"
                              sx={{
                                ml: 1,
                                fontSize: '10px',
                                animation: 'pulse 1.5s infinite ease-in-out',
                                '@keyframes pulse': {
                                  '0%': { opacity: 0.6 },
                                  '50%': { opacity: 1 },
                                  '100%': { opacity: 0.6 },
                                },
                              }}
                            >
                              Saving...
                            </Chip>
                          )}
                        </Typography>
                        <Typography level="body-xs">
                          {item.quantity} • {item.category}
                        </Typography>
                      </Box>
                    </Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                      {item.estimated_cost > 0 && (
                        <Typography level="body-sm" fontWeight="bold">
                          {formatCurrency(item.estimated_cost)}
                        </Typography>
                      )}
                      <IconButton
                        size="md" // Item 178: Larger icon button for mobile
                        color="danger"
                        variant="plain"
                        aria-label={`Delete ${item.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDelete(item.id);
                        }}
                        loading={
                          mutations.deleteItem.isPending &&
                          mutations.deleteItem.variables === item.id
                        }
                      >
                        <Delete />
                      </IconButton>
                    </Box>
                  </Sheet>
                </SwipeableListItem>
              ))}
              {items.length === 0 && (
                <Box sx={{ py: 6, textAlign: 'center' }}>
                  {listError ? (
                    <Typography color="danger">
                      Could not load shopping list: {listErr?.message || 'unknown error'}
                    </Typography>
                  ) : (
                    <Stack spacing={2} sx={{ alignItems: 'center' }}>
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
                        <ShoppingBag sx={{ fontSize: 40, color: 'neutral.400' }} />
                      </Box>
                      <Typography level="title-lg" sx={{ fontWeight: 600 }}>
                        Your Shopping List is Empty
                      </Typography>
                      <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
                        Add items to get started, or use the receipt scanner to import items from
                        your last shop.
                      </Typography>
                      <Button
                        variant="soft"
                        color="primary"
                        startDecorator={<Add />}
                        onClick={() =>
                          document.querySelector('input[placeholder*="Add item"]')?.focus()
                        }
                        sx={{ mt: 1 }}
                      >
                        Add Your First Item
                      </Button>
                      <Typography level="body-xs" color="neutral" sx={{ mt: 2 }}>
                        💡 Tip: Use the receipt scanner to quickly add items from your shopping
                        receipts.
                      </Typography>
                    </Stack>
                  )}
                </Box>
              )}
            </Stack>

            {stats.checkedCount > 0 && (
              <Box sx={{ mt: 3, display: 'flex', justifyContent: 'center' }}>
                <Button
                  variant="plain"
                  color="danger"
                  onClick={handleClearCompleted}
                  loading={mutations.clearCompleted.isPending}
                >
                  Clear Completed ({stats.checkedCount})
                </Button>
              </Box>
            )}
          </Grid>

          {/* Sidebar Stats & Schedules */}
          <Grid xs={12} md={4}>
            <Stack spacing={3}>
              {items.length > 0 && (
                <Card variant="soft" sx={{ p: 2 }}>
                  <Typography level="title-md" startDecorator={<ShoppingBag />}>
                    Shopping Progress
                  </Typography>
                  <LinearProgress
                    determinate
                    value={stats.completionPercent}
                    color={stats.completionPercent === 100 ? 'success' : 'primary'}
                    sx={{ my: 1 }}
                  />
                  <Typography level="body-xs">
                    {stats.checkedCount} of {items.length} items checked
                  </Typography>
                </Card>
              )}
              <Card variant="soft" color="primary" sx={{ p: 2 }}>
                <Typography level="title-md" startDecorator={<Calculate />}>
                  Weekly Total
                </Typography>
                <Typography level="h3" sx={{ my: 1 }}>
                  {formatCurrency(stats.total)}
                </Typography>
                <LinearProgress
                  determinate
                  value={stats.progress}
                  color={stats.total > budgetLimit ? 'danger' : 'success'}
                  sx={{ mb: 1 }}
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography level="body-xs">Limit: {formatCurrency(budgetLimit)}</Typography>
                  <Typography level="body-xs">{Math.round(stats.progress)}%</Typography>
                </Box>
              </Card>

              <Button
                fullWidth
                variant="outlined"
                startDecorator={<FileUpload />}
                onClick={() => setImportModalOpen(true)}
              >
                Import Historical Receipt
              </Button>

              <ShoppingSchedules
                api={api}
                householdId={householdId}
                showNotification={showNotification}
                confirmAction={confirmAction}
              />

              <ShoppingTrends api={api} householdId={householdId} />
            </Stack>
          </Grid>
        </Grid>

        <ReceiptImporter
          open={importModalOpen}
          onClose={() => setImportModalOpen(false)}
          api={api}
          householdId={householdId}
          onImportComplete={() =>
            queryClient.invalidateQueries({
              queryKey: ['households', householdId, 'shopping-list', weekStr],
            })
          }
          showNotification={showNotification}
        />
      </Box>
    </PullToRefresh>
  );
}
