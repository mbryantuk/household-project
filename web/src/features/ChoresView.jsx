import React, { useState, useMemo } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Box,
  Typography,
  Sheet,
  Button,
  Input,
  IconButton,
  Stack,
  Chip,
  Select,
  Option,
  FormControl,
  FormLabel,
  Modal,
  ModalDialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Grid,
  Avatar,
  Table,
  CircularProgress,
  Switch,
  Tooltip,
} from '@mui/joy';
import {
  Add,
  Delete,
  CleaningServices,
  EventRepeat,
  RadioButtonUnchecked,
  Edit,
  LocalFireDepartment,
  Search,
} from '@mui/icons-material';
import { format, parseISO, isPast, isToday, isTomorrow, nextSaturday } from 'date-fns';
import { useQueryClient } from '@tanstack/react-query';
import { getEmojiColor } from '../utils/colors';
import EmojiPicker from '../components/EmojiPicker';
import ModuleHeader from '../components/ui/ModuleHeader';
import AppBottomSheet from '../components/ui/AppBottomSheet';
import FormSection from '../components/ui/FormSection';
import PullToRefresh from '../components/ui/PullToRefresh';
import useUnsavedChanges from '../hooks/useUnsavedChanges';
import UnsavedChangesDialog from '../components/ui/UnsavedChangesDialog';
import { useChores, useChoreStats, useChoreStreaks } from '../hooks/useHouseholdData';
import { triggerConfetti } from '../utils/fx';

const formatCurrency = (val) => {
  const num = parseFloat(val) || 0;
  return num.toLocaleString('en-GB', { style: 'currency', currency: 'GBP' });
};

const getFrequencyLabel = (freq) => {
  switch (freq) {
    case 'daily':
      return 'Daily';
    case 'weekly':
      return 'Weekly';
    case 'monthly':
      return 'Monthly';
    case 'one_off':
      return 'One-off';
    default:
      return freq;
  }
};

const getDueDateColor = (dateStr) => {
  if (!dateStr) return 'neutral';
  const date = parseISO(dateStr);
  if (isPast(date) && !isToday(date)) return 'danger';
  if (isToday(date)) return 'warning';
  if (isTomorrow(date)) return 'primary';
  return 'success';
};

// Item 22: subtle whole-row urgency tint so overdue/today chores are scannable
// at a glance. Only rows that need attention get tinted — upcoming/undated rows
// stay clean to avoid a wall of color.
const getRowBg = (dateStr) => {
  if (!dateStr) return 'transparent';
  const date = parseISO(dateStr);
  if (isPast(date) && !isToday(date)) return 'danger.softBg';
  if (isToday(date)) return 'warning.softBg';
  return 'transparent';
};

export default function ChoresView() {
  const { api, household, showNotification, isDark, members, confirmAction } = useOutletContext();
  const householdId = household?.id;
  const queryClient = useQueryClient();

  const {
    data: chores = [],
    isLoading: choresLoading,
    isError: choresError,
    error: choresErr,
    refetch: refetchChores,
  } = useChores(api, householdId);
  const { data: stats = [], refetch: refetchStats } = useChoreStats(api, householdId);
  const { data: streaks = [], refetch: refetchStreaks } = useChoreStreaks(api, householdId);

  // Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [selectedChore, setSelectedChore] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    assigned_member_id: null,
    frequency: 'weekly',
    value: '',
    next_due_date: format(new Date(), 'yyyy-MM-dd'),
    emoji: '🧹',
    rotate_assignee: false,
  });

  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  // Table enhancements (Item 21): search + sort
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('due_date');

  // Unsaved Changes Protection
  const isDirty = formData.name.trim() !== '' || formData.description.trim() !== '';
  const blocker = useUnsavedChanges(isDirty && isModalOpen);

  const invalidateChores = () => {
    queryClient.invalidateQueries({ queryKey: ['households', householdId, 'chores'] });
  };

  const handleOpenAdd = () => {
    setFormData({
      name: '',
      description: '',
      assigned_member_id: null,
      frequency: 'weekly',
      value: '',
      next_due_date: format(nextSaturday(new Date()), 'yyyy-MM-dd'),
      emoji: '🧹',
      rotate_assignee: false,
    });
    setIsEditMode(false);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (chore) => {
    setSelectedChore(chore);
    setFormData({
      name: chore.name,
      description: chore.description || '',
      assigned_member_id: chore.assigned_member_id,
      frequency: chore.frequency,
      value: chore.value,
      next_due_date: chore.next_due_date || format(new Date(), 'yyyy-MM-dd'),
      emoji: chore.emoji || '🧹',
      rotate_assignee: !!chore.rotate_assignee,
    });
    setIsEditMode(true);
    setIsModalOpen(true);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        ...formData,
        value: parseFloat(formData.value) || 0,
        assigned_member_id: formData.assigned_member_id
          ? parseInt(formData.assigned_member_id)
          : null,
        rotate_assignee: formData.rotate_assignee ? 1 : 0,
      };

      if (isEditMode && selectedChore) {
        await api.put(`/households/${householdId}/chores/${selectedChore.id}`, payload);
        showNotification('Chore updated', 'success');
      } else {
        await api.post(`/households/${householdId}/chores`, payload);
        showNotification('Chore added', 'success');
      }
      setIsModalOpen(false);
      invalidateChores();
    } catch {
      showNotification('Operation failed', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    confirmAction('Delete Chore', 'Are you sure you want to delete this chore?', async () => {
      try {
        await api.delete(`/households/${householdId}/chores/${id}`);
        invalidateChores();
        showNotification('Chore deleted', 'success');
      } catch {
        showNotification('Failed to delete', 'danger');
      }
    });
  };

  const handleComplete = async (chore) => {
    try {
      await api.post(`/households/${householdId}/chores/${chore.id}/complete`, {
        date: new Date().toISOString(),
      });

      triggerConfetti();
      showNotification(`Completed: ${chore.name} (+${formatCurrency(chore.value)})`, 'success');
      invalidateChores();
    } catch {
      showNotification('Failed to complete chore', 'danger');
    }
  };

  // Item 21: search + sort the chore list
  const visibleChores = useMemo(() => {
    let list = chores.filter((c) => c.next_due_date);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((c) => {
        const assignee = (members || []).find((m) => m.id === c.assigned_member_id);
        return (
          (c.name || '').toLowerCase().includes(q) ||
          (c.description || '').toLowerCase().includes(q) ||
          (assignee?.name || '').toLowerCase().includes(q)
        );
      });
    }
    const sorted = [...list];
    if (sortBy === 'due_date') {
      sorted.sort((a, b) => (a.next_due_date || '').localeCompare(b.next_due_date || ''));
    } else if (sortBy === 'name') {
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    } else if (sortBy === 'value') {
      sorted.sort((a, b) => (parseFloat(b.value) || 0) - (parseFloat(a.value) || 0));
    }
    return sorted;
  }, [chores, searchQuery, sortBy, members]);

  if (choresLoading && chores.length === 0) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 10 }}>
        <CircularProgress />
      </Box>
    );
  }

  return (
    <PullToRefresh
      onRefresh={async () => {
        await Promise.all([refetchChores(), refetchStats(), refetchStreaks()]);
      }}
    >
      <Box data-testid="chores-view" sx={{ width: '100%', mx: 'auto', pb: 10 }}>
        <ModuleHeader
          title="Chores Tracker"
          titleTestId="chores-heading"
          description="Assign tasks, track completion, and manage pocket money."
          emoji="🧹"
          isDark={isDark}
          action={
            <Button startDecorator={<Add />} onClick={handleOpenAdd}>
              Add Chore
            </Button>
          }
        />

        {/* Gamification / Earnings Widget */}
        <Grid container spacing={2} sx={{ mb: 4 }}>
          {stats.map((stat) => {
            const streak = streaks.find((s) => s.member_id === stat.id);
            const currentStreak = streak?.current_streak || 0;
            return (
              <Grid key={stat.id} xs={12} sm={6} md={4} lg={3}>
                <Sheet
                  variant="outlined"
                  sx={{ p: 2, borderRadius: 'md', display: 'flex', alignItems: 'center', gap: 2 }}
                >
                  <Avatar size="lg" sx={{ bgcolor: getEmojiColor(stat.emoji || '👤', isDark) }}>
                    {stat.emoji || '👤'}
                  </Avatar>
                  <Box sx={{ flexGrow: 1 }}>
                    <Typography level="title-sm">{stat.name}</Typography>
                    <Typography level="body-xs" color="neutral">
                      {stat.tasks_completed} Tasks Done
                    </Typography>
                    {currentStreak > 0 && (
                      <Chip
                        size="sm"
                        variant="soft"
                        color="warning"
                        startDecorator={<LocalFireDepartment sx={{ fontSize: '0.9rem' }} />}
                        sx={{ mt: 0.5 }}
                      >
                        {currentStreak} day streak
                      </Chip>
                    )}
                  </Box>
                  <Box sx={{ textAlign: 'right' }}>
                    <Typography level="h4" color="success">
                      {formatCurrency(stat.total_earned)}
                    </Typography>
                    <Typography level="body-xs" color="neutral">
                      Earned
                    </Typography>
                  </Box>
                </Sheet>
              </Grid>
            );
          })}
        </Grid>

        {/* Item 21: Search + Sort toolbar */}
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={2}
          sx={{ mb: 2, alignItems: { sm: 'center' } }}
        >
          <Input
            placeholder="Search chores by name, description, or assignee…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            startDecorator={<Search />}
            sx={{ flexGrow: 1, maxWidth: { sm: 420 } }}
          />
          <Select value={sortBy} onChange={(e, v) => setSortBy(v)} size="sm" sx={{ minWidth: 180 }}>
            <Option value="due_date">Sort: Due Date</Option>
            <Option value="name">Sort: Name</Option>
            <Option value="value">Sort: Value</Option>
          </Select>
        </Stack>

        {/* Chores List */}
        <Sheet variant="outlined" sx={{ borderRadius: 'md', overflowX: 'auto' }}>
          <Table hoverRow sx={{ '--TableCell-paddingX': '16px' }}>
            <thead>
              <tr>
                <th style={{ width: 60 }}></th>
                <th>Task</th>
                <th>Assignee</th>
                <th>Frequency</th>
                <th>Due Date</th>
                <th style={{ textAlign: 'right' }}>Value</th>
                <th style={{ width: 100, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {chores.length === 0 && !searchQuery && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '40px' }}>
                    {choresError ? (
                      <Typography color="danger">
                        Could not load chores: {choresErr?.message || 'unknown error'}
                      </Typography>
                    ) : (
                      <Stack spacing={2} sx={{ alignItems: 'center', py: 4 }}>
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
                          <CleaningServices sx={{ fontSize: 40, color: 'neutral.400' }} />
                        </Box>
                        <Typography level="title-lg" sx={{ fontWeight: 600 }}>
                          All Chores Complete! 🎉
                        </Typography>
                        <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
                          Your household is spotless! Add new chores to keep things running
                          smoothly.
                        </Typography>
                        <Button
                          variant="soft"
                          color="primary"
                          startDecorator={<Add />}
                          onClick={handleOpenAdd}
                          sx={{ mt: 1 }}
                        >
                          Add Your First Chore
                        </Button>
                        <Typography level="body-xs" color="neutral" sx={{ mt: 2 }}>
                          💡 Tip: Set up recurring chores for regular tasks like taking out trash or
                          cleaning bathrooms.
                        </Typography>
                      </Stack>
                    )}
                  </td>
                </tr>
              )}
              {chores.length > 0 && visibleChores.length === 0 && searchQuery && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '40px' }}>
                    <Stack spacing={2} sx={{ alignItems: 'center', py: 4 }}>
                      <Search sx={{ fontSize: 40, color: 'neutral.400' }} />
                      <Typography level="title-lg" sx={{ fontWeight: 600 }}>
                        No chores match "{searchQuery}"
                      </Typography>
                      <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
                        Try a different search term or clear the search to see all chores.
                      </Typography>
                      <Button
                        variant="soft"
                        color="neutral"
                        onClick={() => setSearchQuery('')}
                        sx={{ mt: 1 }}
                      >
                        Clear Search
                      </Button>
                    </Stack>
                  </td>
                </tr>
              )}
              {visibleChores.map((chore) => {
                const assignee = (members || []).find((m) => m.id === chore.assigned_member_id);
                return (
                  <tr
                    key={chore.id}
                    sx={{
                      bgcolor: getRowBg(chore.next_due_date),
                      transition: 'background-color 0.15s ease',
                    }}
                  >
                    <td>
                      <IconButton
                        variant="plain"
                        color="neutral"
                        aria-label="Complete Task"
                        onClick={() => handleComplete(chore)}
                        sx={{ '&:hover': { color: 'success.500' } }}
                      >
                        <RadioButtonUnchecked />
                      </IconButton>
                    </td>
                    <td>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Avatar size="sm" variant="soft" role="img" aria-hidden="true">
                          {chore.emoji}
                        </Avatar>
                        <Box>
                          <Typography level="title-sm">{chore.name}</Typography>
                          {chore.description && (
                            <Typography level="body-xs">{chore.description}</Typography>
                          )}
                        </Box>
                      </Box>
                    </td>
                    <td>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        {assignee ? (
                          <Chip
                            size="sm"
                            variant="soft"
                            color="neutral"
                            startDecorator={
                              <span role="img" aria-hidden="true">
                                {assignee.emoji}
                              </span>
                            }
                          >
                            {assignee.name}
                          </Chip>
                        ) : (
                          <Chip size="sm" variant="plain" color="neutral">
                            Unassigned
                          </Chip>
                        )}
                        {!!chore.rotate_assignee && (
                          <Tooltip
                            title="Rotates to the next member on completion"
                            variant="outlined"
                          >
                            <EventRepeat sx={{ fontSize: '0.9rem', color: 'primary.400' }} />
                          </Tooltip>
                        )}
                      </Box>
                    </td>
                    <td>
                      <Typography
                        level="body-sm"
                        startDecorator={
                          <EventRepeat sx={{ fontSize: '1rem', color: 'neutral.400' }} />
                        }
                      >
                        {getFrequencyLabel(chore.frequency)}
                      </Typography>
                    </td>
                    <td>
                      {chore.next_due_date ? (
                        <Chip size="sm" variant="soft" color={getDueDateColor(chore.next_due_date)}>
                          {format(parseISO(chore.next_due_date), 'do MMM')}
                        </Chip>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      {chore.value > 0 ? (
                        <Typography level="body-sm" fontWeight="bold" color="success">
                          {formatCurrency(chore.value)}
                        </Typography>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
                        <IconButton
                          size="sm"
                          variant="plain"
                          aria-label="Edit Chore"
                          onClick={() => handleOpenEdit(chore)}
                        >
                          <Edit fontSize="small" />
                        </IconButton>
                        <IconButton
                          size="sm"
                          variant="plain"
                          color="danger"
                          aria-label="Delete Chore"
                          onClick={() => handleDelete(chore.id)}
                        >
                          <Delete fontSize="small" />
                        </IconButton>
                      </Box>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Sheet>

        <AppBottomSheet
          open={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          title={isEditMode ? 'Edit Chore' : 'Add New Chore'}
        >
          <form onSubmit={handleSubmit}>
            <Stack spacing={2}>
              <FormSection title="General Information" icon="📋" showDivider={false}>
                <Box sx={{ display: 'flex', gap: 2 }}>
                  <IconButton
                    variant="outlined"
                    aria-label="Choose emoji"
                    onClick={() => setEmojiPickerOpen(true)}
                    sx={{ width: 48, height: 48, fontSize: '1.5rem', flexShrink: 0 }}
                  >
                    {formData.emoji}
                  </IconButton>
                  <FormControl required sx={{ flexGrow: 1 }}>
                    <FormLabel>Task Name</FormLabel>
                    <Input
                      name="name"
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      autoFocus
                    />
                  </FormControl>
                </Box>

                <FormControl>
                  <FormLabel>Description (Optional)</FormLabel>
                  <Input
                    name="description"
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  />
                </FormControl>
              </FormSection>

              <FormSection title="Assignment & Frequency" icon="🔁">
                <Grid container spacing={2}>
                  <Grid xs={6}>
                    <FormControl>
                      <FormLabel>Assign To</FormLabel>
                      <Select
                        value={formData.assigned_member_id}
                        onChange={(_e, v) => setFormData({ ...formData, assigned_member_id: v })}
                      >
                        <Option value={null}>Unassigned</Option>
                        {(members || []).map((m) => (
                          <Option key={m.id} value={m.id}>
                            {m.emoji} {m.name}
                          </Option>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid xs={6}>
                    <FormControl>
                      <FormLabel>Frequency</FormLabel>
                      <Select
                        value={formData.frequency}
                        onChange={(_e, v) => setFormData({ ...formData, frequency: v })}
                      >
                        <Option value="one_off">One-off</Option>
                        <Option value="daily">Daily</Option>
                        <Option value="weekly">Weekly</Option>
                        <Option value="monthly">Monthly</Option>
                      </Select>
                    </FormControl>
                  </Grid>
                </Grid>
              </FormSection>

              <FormSection title="Value & Deadline" icon="📅">
                <Grid container spacing={2}>
                  <Grid xs={6}>
                    <FormControl>
                      <FormLabel>Value (£)</FormLabel>
                      <Input
                        type="number"
                        min="0"
                        startDecorator="£"
                        value={formData.value}
                        onChange={(e) => setFormData({ ...formData, value: e.target.value })}
                        slotProps={{ input: { step: '0.01' } }}
                      />
                    </FormControl>
                  </Grid>
                  <Grid xs={6}>
                    <FormControl>
                      <FormLabel>Next Due Date</FormLabel>
                      <Input
                        type="date"
                        value={formData.next_due_date}
                        onChange={(e) =>
                          setFormData({ ...formData, next_due_date: e.target.value })
                        }
                      />
                    </FormControl>
                  </Grid>
                </Grid>
              </FormSection>

              {/* Item 19: fair chore rotation */}
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 2,
                  px: 2,
                  py: 1.5,
                  borderRadius: 'md',
                  bgcolor: 'background.level1',
                }}
              >
                <Box>
                  <Typography level="title-sm">Rotate assignee</Typography>
                  <Typography level="body-xs" color="neutral">
                    On completion, pass this chore to the next household member for a fair
                    distribution.
                  </Typography>
                </Box>
                <Switch
                  checked={!!formData.rotate_assignee}
                  onChange={(e) => setFormData({ ...formData, rotate_assignee: e.target.checked })}
                />
              </Box>

              <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 3 }}>
                <Button variant="plain" color="neutral" onClick={() => setIsModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" loading={submitting}>
                  {isEditMode ? 'Save Changes' : 'Create Task'}
                </Button>
              </Box>
            </Stack>
          </form>
        </AppBottomSheet>

        <EmojiPicker
          open={emojiPickerOpen}
          onClose={() => setEmojiPickerOpen(false)}
          onEmojiSelect={(e) => {
            setFormData({ ...formData, emoji: e });
            setEmojiPickerOpen(false);
          }}
          isDark={isDark}
        />
        <UnsavedChangesDialog blocker={blocker} />
      </Box>
    </PullToRefresh>
  );
}
