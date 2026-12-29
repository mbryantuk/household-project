import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useOutletContext, useParams } from 'react-router-dom';
import {
  Box,
  Typography,
  Button,
  Sheet,
  Divider,
  DialogTitle,
  DialogContent,
  DialogActions,
  FormControl,
  FormLabel,
  Input,
  Select,
  Option,
  Stack,
  IconButton,
  Tooltip,
  Switch,
  Grid,
  ToggleButtonGroup,
  Modal,
  ModalDialog,
  Textarea,
  Chip,
  Avatar,
} from '@mui/joy';
import {
  Add,
  Delete,
  Event as EventIcon,
  Cake,
  Favorite,
  Star,
  Edit,
  ChevronLeft,
  ChevronRight,
  List as ListIcon,
  CalendarMonth,
  CalendarToday,
  ViewWeek,
  FileDownload,
  FileUpload,
} from '@mui/icons-material';
import { Calendar, dateFnsLocalizer, Views } from 'react-big-calendar';
import format from 'date-fns/format';
import parse from 'date-fns/parse';
import startOfWeek from 'date-fns/startOfWeek';
import getDay from 'date-fns/getDay';
import enUS from 'date-fns/locale/en-US';
import {
  addDays,
  addWeeks,
  addMonths,
  isBefore,
  startOfDay,
  endOfDay,
  differenceInCalendarDays,
  isValid,
  startOfMonth,
  endOfMonth,
  endOfWeek,
  eachDayOfInterval,
  isSameDay,
  isSameMonth,
} from 'date-fns';
import 'react-big-calendar/lib/css/react-big-calendar.css';

import EmojiPicker from '../components/EmojiPicker';
import ModuleHeader from '../components/ui/ModuleHeader';
import { getEmojiColor } from '../utils/colors';
import {
  expandCalendarEvents,
  generateIcalExport,
  parseIcalImport,
  formatEventDateRange,
  describeRecurrence,
  describeReminder,
} from './calendarEvents';

const locales = { 'en-US': enUS };

const localizer = dateFnsLocalizer({
  format,
  parse,
  startOfWeek,
  getDay,
  locales,
});

const EVENT_TYPES = [
  { value: 'event', label: 'Event', icon: <EventIcon />, color: 'var(--joy-palette-primary-500)' },
  { value: 'birthday', label: 'Birthday', icon: <Cake />, color: 'var(--joy-palette-success-500)' },
  {
    value: 'anniversary',
    label: 'Anniversary',
    icon: <Favorite />,
    color: 'var(--joy-palette-danger-500)',
  },
  { value: 'holiday', label: 'Holiday', icon: <Star />, color: 'var(--joy-palette-warning-500)' },
];

const RECURRENCE_OPTIONS = [
  { value: 'none', label: 'Does not repeat' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
];

const CUSTOM_VIEWS = {
  TIMELINE: 'timeline',
};

// Mini calendar component for sidebar navigation
function MiniCalendar({ date, onDateSelect, events }) {
  const today = new Date();
  const [viewDate, setViewDate] = useState(startOfMonth(date));

  // Follow the main calendar's date when the user navigates months there.
  useEffect(() => {
    if (!isSameMonth(date, viewDate)) {
      // Intentional: sync mini-calendar month when the main calendar navigates.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setViewDate(startOfMonth(date));
    }
  }, [date, viewDate]);

  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(viewDate), { weekStartsOn: 1 });
    const end = endOfWeek(endOfMonth(viewDate), { weekStartsOn: 1 });
    return eachDayOfInterval({ start, end });
  }, [viewDate]);

  const eventCounts = useMemo(() => {
    const counts = {};
    events.forEach((event) => {
      if (event.start && isValid(event.start)) {
        const key = format(event.start, 'yyyy-MM-dd');
        counts[key] = (counts[key] || 0) + 1;
      }
    });
    return counts;
  }, [events]);

  return (
    <Sheet variant="outlined" sx={{ p: 2, borderRadius: 'md' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <IconButton
          size="sm"
          variant="plain"
          aria-label="Previous month"
          onClick={() => setViewDate(addMonths(viewDate, -1))}
        >
          <ChevronLeft />
        </IconButton>
        <Typography level="title-sm">{format(viewDate, 'MMMM yyyy')}</Typography>
        <IconButton
          size="sm"
          variant="plain"
          aria-label="Next month"
          onClick={() => setViewDate(addMonths(viewDate, 1))}
        >
          <ChevronRight />
        </IconButton>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px' }}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, i) => (
          <Box key={i}>
            <Typography
              level="body-xs"
              sx={{ textAlign: 'center', fontWeight: 'bold', opacity: 0.6 }}
            >
              {day}
            </Typography>
          </Box>
        ))}
        {days.map((day) => {
          const dateStr = format(day, 'yyyy-MM-dd');
          const isToday = isSameDay(day, today);
          const isCurrentMonth = isSameMonth(day, viewDate);
          const isSelected = isSameDay(day, date);
          const eventCount = eventCounts[dateStr] || 0;

          return (
            <Box
              key={dateStr}
              role="button"
              tabIndex={0}
              onClick={() => onDateSelect(day)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onDateSelect(day);
                }
              }}
              sx={{
                textAlign: 'center',
                py: 0.5,
                borderRadius: 'sm',
                cursor: 'pointer',
                position: 'relative',
                opacity: isCurrentMonth ? 1 : 0.3,
                bgcolor: isSelected ? 'primary.softBg' : 'transparent',
                color: isSelected ? 'primary.500' : 'inherit',
                fontWeight: isToday ? 'bold' : 'normal',
                '&:hover': { bgcolor: isSelected ? 'primary.softBg' : 'background.level1' },
              }}
            >
              <Typography level="body-xs">{format(day, 'd')}</Typography>
              {eventCount > 0 && (
                <Box
                  sx={{
                    position: 'absolute',
                    bottom: 2,
                    left: '50%',
                    transform: 'translateX(-50%)',
                    width: 4,
                    height: 4,
                    borderRadius: '50%',
                    bgcolor: 'primary.main',
                  }}
                />
              )}
            </Box>
          );
        })}
      </Box>
    </Sheet>
  );
}

function TimelineView({ events, onSelectEvent, isDark }) {
  const now = startOfDay(new Date());
  const upcomingEvents = useMemo(
    () =>
      events
        .filter((e) => e.start && isValid(e.start) && !isBefore(endOfDay(e.start), now))
        .sort((a, b) => a.start.getTime() - b.start.getTime()),
    [events, now]
  );

  return (
    <Box sx={{ overflowY: 'auto', height: '100%', p: 1 }}>
      <Stack spacing={1.5}>
        {upcomingEvents.length === 0 ? (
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
              <EventIcon sx={{ fontSize: 40, color: 'neutral.400' }} />
            </Box>
            <Typography level="title-lg" sx={{ fontWeight: 600 }}>
              No Upcoming Events
            </Typography>
            <Typography level="body-md" color="neutral" sx={{ maxWidth: 400 }}>
              Your calendar is clear! Add events to keep track of birthdays, anniversaries, and
              important dates.
            </Typography>
            <Button
              variant="soft"
              color="primary"
              startDecorator={<Add />}
              onClick={() => onSelectEvent({ start: new Date(), end: new Date() })}
              sx={{ mt: 1 }}
            >
              Add Your First Event
            </Button>
            <Stack
              direction="row"
              spacing={1}
              sx={{ mt: 2, flexWrap: 'wrap', justifyContent: 'center' }}
            >
              <Chip
                size="sm"
                variant="outlined"
                startDecorator={<Cake />}
                onClick={() =>
                  onSelectEvent({ start: new Date(), end: new Date(), type: 'birthday' })
                }
                sx={{ cursor: 'pointer' }}
              >
                Birthday
              </Chip>
              <Chip
                size="sm"
                variant="outlined"
                startDecorator={<Favorite />}
                onClick={() =>
                  onSelectEvent({ start: new Date(), end: new Date(), type: 'anniversary' })
                }
                sx={{ cursor: 'pointer' }}
              >
                Anniversary
              </Chip>
              <Chip
                size="sm"
                variant="outlined"
                startDecorator={<Star />}
                onClick={() =>
                  onSelectEvent({ start: new Date(), end: new Date(), type: 'holiday' })
                }
                sx={{ cursor: 'pointer' }}
              >
                Holiday
              </Chip>
            </Stack>
          </Stack>
        ) : (
          upcomingEvents.map((event) => {
            const daysAway = differenceInCalendarDays(startOfDay(event.start), now);
            const label =
              daysAway === 0 ? 'Today' : daysAway === 1 ? 'Tomorrow' : `${daysAway} days away`;
            const color = daysAway === 0 ? 'primary' : daysAway <= 7 ? 'warning' : 'neutral';
            const emoji = event.resource?.emoji || '📅';

            return (
              <Sheet
                key={event.id}
                variant="outlined"
                role="button"
                tabIndex={0}
                onClick={() => onSelectEvent(event)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectEvent(event);
                  }
                }}
                sx={{
                  p: 2,
                  borderRadius: 'md',
                  cursor: 'pointer',
                  '&:hover': { bgcolor: 'background.level1' },
                  display: 'flex',
                  alignItems: 'center',
                  gap: 2,
                }}
              >
                <Avatar
                  size="lg"
                  sx={{
                    bgcolor: getEmojiColor(emoji, isDark),
                    fontSize: '1.5rem',
                  }}
                >
                  {emoji}
                </Avatar>

                <Box sx={{ textAlign: 'center', minWidth: 60 }}>
                  <Typography level="title-lg" sx={{ lineHeight: 1 }}>
                    {format(event.start, 'd')}
                  </Typography>
                  <Typography level="body-xs" textTransform="uppercase" fontWeight="bold">
                    {format(event.start, 'MMM')}
                  </Typography>
                </Box>

                <Divider orientation="vertical" />

                <Box sx={{ flexGrow: 1 }}>
                  <Typography level="title-md">{event.title}</Typography>
                  <Typography level="body-xs" textColor="neutral.500">
                    {format(event.start, 'EEEE, d MMMM yyyy')}
                  </Typography>
                </Box>

                <Chip variant="soft" color={color} size="sm" sx={{ fontWeight: 'bold' }}>
                  {label}
                </Chip>
              </Sheet>
            );
          })
        )}
      </Stack>
    </Box>
  );
}

/** Item 30: one label/value row in the event details panel. Hides itself when
 *  there is nothing to show, so callers can pass optional fields directly. */
function EventDetailRow({ label, value }) {
  if (value === null || value === undefined || value === '') return null;
  return (
    <Box>
      <Typography level="body-xs" textColor="neutral.500">
        {label}
      </Typography>
      <Typography level="body-sm">{value}</Typography>
    </Box>
  );
}

const EVENT_TYPE_LABELS = {
  event: 'Event',
  birthday: 'Birthday',
  anniversary: 'Anniversary',
  holiday: 'Holiday',
  cost: 'Cost',
  renewal: 'Renewal',
  task: 'Task',
};

export default function CalendarView() {
  const {
    api,
    isDark,
    confirmAction,
    showNotification,
    members = [],
    fetchHhMembers,
  } = useOutletContext();
  const { id: householdId } = useParams();

  const [rawDates, setRawDates] = useState([]);
  const [open, setOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [detailsEvent, setDetailsEvent] = useState(null);
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [selectedEmoji, setSelectedEmoji] = useState('📅');
  const icalFileInputRef = useRef(null);
  const membersFetchedRef = useRef(false);

  const [date, setDate] = useState(new Date());
  const [view, setView] = useState(CUSTOM_VIEWS.TIMELINE);

  const [recurrence, setRecurrence] = useState('none');

  const fetchDates = useCallback(() => {
    api
      .get(`/households/${householdId}/calendar`)
      .then((res) => {
        setRawDates(res.data || []);
      })
      .catch((err) => {
        console.error('Failed to fetch dates', err);
        if (showNotification) showNotification('Failed to load calendar', 'error');
      });
  }, [api, householdId, showNotification]);

  useEffect(() => {
    fetchDates();
  }, [fetchDates]);

  // Item 30: load household members once so the details panel can show an
  // event's assigned member by name. Ref-guarded so it never re-fires (and
  // skipped entirely if members are already loaded).
  useEffect(() => {
    if (membersFetchedRef.current) return;
    if (members.length > 0) {
      membersFetchedRef.current = true;
      return;
    }
    if (householdId && typeof fetchHhMembers === 'function') {
      membersFetchedRef.current = true;
      fetchHhMembers(householdId);
    }
  }, [members.length, householdId, fetchHhMembers]);

  const events = useMemo(() => expandCalendarEvents(rawDates), [rawDates]);

  const handleSelectSlot = ({ start }) => {
    setEditingEvent(null);
    setSelectedEmoji('📅');
    setRecurrence('none');
    setEditingEvent({ date: format(start, 'yyyy-MM-dd'), end_date: format(start, 'yyyy-MM-dd') });
    setOpen(true);
  };

  // Item 30: clicking an event opens a read-first details panel (rather than
  // jumping straight into the edit form or, for costs/holidays, a bare toast).
  // Edit/delete actions live in the panel footer.
  const handleSelectEvent = (event) => {
    setDetailsEvent(event.resource);
  };

  // Move from the details panel into the edit dialog (Item 30).
  const openEditFromDetails = () => {
    const original = detailsEvent;
    if (!original) return;
    setEditingEvent({
      ...original,
      date: original.date ? String(original.date).split('T')[0] : '',
      end_date: original.end_date
        ? String(original.end_date).split('T')[0]
        : original.date
          ? String(original.date).split('T')[0]
          : '',
    });
    setSelectedEmoji(original.emoji || '📅');
    setRecurrence(original.recurrence || 'none');
    setDetailsEvent(null);
    setOpen(true);
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const data = Object.fromEntries(formData.entries());
    data.emoji = selectedEmoji;
    data.is_all_day = 1;
    data.recurrence = recurrence;
    const method = editingEvent?.id ? 'put' : 'post';
    const url = editingEvent?.id
      ? `/households/${householdId}/calendar/${editingEvent.id}`
      : `/households/${householdId}/calendar`;
    api[method](url, data)
      .then(() => {
        setOpen(false);
        fetchDates();
        showNotification(editingEvent?.id ? 'Event updated' : 'Event created', 'success');
      })
      .catch((err) => {
        console.error(err);
        showNotification('Operation failed', 'error');
      });
  };

  const performDelete = (id, onClose) => {
    confirmAction(
      'Delete Event',
      "Are you sure you want to delete this event? If it's recurring, all future events will be removed.",
      () => {
        api
          .delete(`/households/${householdId}/calendar/${id}`)
          .then(() => {
            onClose();
            fetchDates();
            if (showNotification) showNotification('Event deleted', 'info');
          })
          .catch(() => {
            if (showNotification) showNotification('Failed to delete event', 'danger');
          });
      }
    );
  };

  const handleDelete = () => {
    if (!editingEvent?.id) return;
    performDelete(editingEvent.id, () => setOpen(false));
  };

  // Item 30: delete from the details panel. Virtual events (cost / renewal
  // projections) back onto other tables and have no editable calendar row, so
  // they stay read-only.
  const handleDeleteFromDetails = () => {
    if (!detailsEvent?.id || detailsEvent.is_virtual) return;
    performDelete(detailsEvent.id, () => setDetailsEvent(null));
  };

  // Item 25: export the household calendar as an iCal (.ics) file that imports
  // cleanly into Google Calendar / Apple Calendar. Recurring events are written
  // as RRULEs (not expanded instances) so they stay editable after import.
  const handleExportIcal = () => {
    if (!rawDates.length) {
      if (showNotification) showNotification('No events to export', 'info');
      return;
    }
    try {
      const ics = generateIcalExport(rawDates);
      const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hearthstone-calendar.ics';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (showNotification) showNotification(`Exported ${rawDates.length} events`, 'success');
    } catch (err) {
      console.error('iCal export failed', err);
      if (showNotification) showNotification('Export failed', 'error');
    }
  };

  // Item 25: import events from an iCal (.ics) file (e.g. exported from Google
  // or Apple Calendar). Parsing is defensive; every event with a valid date is
  // POSTed as a new calendar entry.
  const handleImportIcal = async (e) => {
    const file = e.target.files?.[0];
    // Reset so re-selecting the same file re-fires onChange.
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseIcalImport(text);
      if (!parsed.length) {
        if (showNotification) showNotification('No importable events found in that file', 'info');
        return;
      }
      const results = await Promise.allSettled(
        parsed.map((ev) => api.post(`/households/${householdId}/calendar`, ev))
      );
      const created = results.filter((r) => r.status === 'fulfilled').length;
      results.forEach((r, i) => {
        if (r.status === 'rejected')
          console.error('Failed to import event', parsed[i]?.title, r.reason);
      });
      fetchDates();
      if (showNotification) {
        showNotification(
          created > 0 ? `Imported ${created} event${created === 1 ? '' : 's'}` : 'Import failed',
          created > 0 ? 'success' : 'error'
        );
      }
    } catch (err) {
      console.error('iCal import failed', err);
      if (showNotification) showNotification('Import failed', 'error');
    }
  };

  return (
    <Box
      sx={{ height: 'calc(100vh - 100px)', display: 'flex', flexDirection: 'column' }}
      data-testid="calendar-view"
    >
      <ModuleHeader
        title="Calendar"
        titleTestId="calendar-heading"
        description="Track events, holidays, and recurring bills."
        emoji="📅"
        isDark={isDark}
        action={
          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            sx={{ flexWrap: 'wrap', justifyContent: 'flex-end', width: { xs: '100%', md: 'auto' } }}
          >
            <ToggleButtonGroup
              value={view}
              onChange={(e, v) => v && setView(v)}
              size="sm"
              variant="outlined"
              sx={{ display: { xs: 'none', sm: 'flex' } }}
            >
              <Button value={CUSTOM_VIEWS.TIMELINE} startDecorator={<ListIcon />}>
                Timeline
              </Button>
              <Button value={Views.MONTH} startDecorator={<CalendarMonth />}>
                Month
              </Button>
              <Button value={Views.WEEK} startDecorator={<ViewWeek />}>
                Week
              </Button>
            </ToggleButtonGroup>

            <Select
              size="sm"
              value={view}
              onChange={(e, v) => setView(v)}
              sx={{ display: { xs: 'flex', sm: 'none' }, minWidth: 120 }}
            >
              <Option value={CUSTOM_VIEWS.TIMELINE}>Timeline</Option>
              <Option value={Views.MONTH}>Month</Option>
              <Option value={Views.WEEK}>Week</Option>
            </Select>

            {view !== CUSTOM_VIEWS.TIMELINE && (
              <>
                <Button variant="outlined" size="sm" onClick={() => setDate(new Date())}>
                  Today
                </Button>
                <IconButton
                  size="sm"
                  variant="outlined"
                  aria-label="Previous period"
                  onClick={() => {
                    if (view === Views.MONTH) setDate(addMonths(date, -1));
                    else if (view === Views.WEEK) setDate(addWeeks(date, -1));
                    else setDate(addDays(date, -1));
                  }}
                >
                  <ChevronLeft />
                </IconButton>
                <Typography
                  level="title-lg"
                  sx={{
                    minWidth: { xs: 120, md: 180 },
                    textAlign: 'center',
                    fontSize: { xs: '0.9rem', md: '1.1rem' },
                  }}
                >
                  {view === Views.MONTH
                    ? format(date, 'MMMM yyyy')
                    : `Week of ${format(startOfWeek(date, { weekStartsOn: 1 }), 'MMM d')}`}
                </Typography>
                <IconButton
                  size="sm"
                  variant="outlined"
                  aria-label="Next period"
                  onClick={() => {
                    if (view === Views.MONTH) setDate(addMonths(date, 1));
                    else if (view === Views.WEEK) setDate(addWeeks(date, 1));
                    else setDate(addDays(date, 1));
                  }}
                >
                  <ChevronRight />
                </IconButton>
              </>
            )}

            <Divider
              orientation="vertical"
              sx={{ mx: 1, height: 24, display: { xs: 'none', md: 'block' } }}
            />
            <Tooltip title="Import from .ics file">
              <IconButton
                variant="outlined"
                size="sm"
                aria-label="Import calendar from iCal file"
                onClick={() => icalFileInputRef.current?.click()}
              >
                <FileUpload />
              </IconButton>
            </Tooltip>
            <input
              ref={icalFileInputRef}
              type="file"
              accept=".ics,text/calendar"
              style={{ display: 'none' }}
              onChange={handleImportIcal}
              aria-hidden="true"
              tabIndex={-1}
            />
            <Tooltip title="Export calendar (.ics)">
              <IconButton
                variant="outlined"
                size="sm"
                aria-label="Export calendar as iCal file"
                onClick={handleExportIcal}
              >
                <FileDownload />
              </IconButton>
            </Tooltip>
            <Button
              variant="solid"
              startDecorator={<Add />}
              onClick={() => handleSelectSlot({ start: new Date() })}
            >
              <Box component="span" sx={{ display: { xs: 'none', md: 'inline' } }}>
                New Event
              </Box>
            </Button>
          </Stack>
        }
      />

      <Box sx={{ display: 'flex', gap: 2, flexGrow: 1, minHeight: 0 }}>
        {/* Mini calendar sidebar for quick date navigation (desktop only) */}
        <Box
          sx={{
            display: { xs: 'none', md: 'block' },
            width: 240,
            flexShrink: 0,
            overflowY: 'auto',
          }}
        >
          <MiniCalendar
            date={date}
            events={events}
            onDateSelect={(d) => {
              setDate(d);
              if (view === CUSTOM_VIEWS.TIMELINE) setView(Views.MONTH);
            }}
          />
        </Box>

        <Sheet
          variant="outlined"
          sx={{
            flexGrow: 1,
            minWidth: 0,
            p: 2,
            borderRadius: 'md',
            overflow: 'hidden',
            bgcolor: 'background.surface',
          }}
        >
          {view === CUSTOM_VIEWS.TIMELINE ? (
            <TimelineView events={events} onSelectEvent={handleSelectEvent} isDark={isDark} />
          ) : (
            <Calendar
              localizer={localizer}
              events={events}
              startAccessor="start"
              endAccessor="end"
              style={{ height: '100%' }}
              views={[Views.MONTH, Views.WEEK]}
              view={view === CUSTOM_VIEWS.TIMELINE ? Views.MONTH : view}
              onView={(v) => setView(v)}
              date={date}
              onNavigate={(d) => setDate(d)}
              selectable
              onSelectSlot={handleSelectSlot}
              onSelectEvent={handleSelectEvent}
              popup
              toolbar={false}
              components={{
                event: ({ event }) => (
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <Typography level="body-xs" sx={{ color: 'inherit' }}>
                      {event.resource?.emoji}
                    </Typography>
                    <Typography
                      level="body-xs"
                      sx={{ color: 'inherit', fontWeight: 'bold' }}
                      noWrap
                    >
                      {event.title}
                    </Typography>
                  </Box>
                ),
              }}
              eventPropGetter={(event) => {
                if (event.color) return { style: { backgroundColor: event.color, border: 'none' } };
                return {
                  style: { backgroundColor: 'var(--joy-palette-primary-solidBg)', border: 'none' },
                };
              }}
            />
          )}
        </Sheet>
      </Box>

      {/* Item 30: read-first event details panel with quick edit/delete. */}
      <Modal open={!!detailsEvent} onClose={() => setDetailsEvent(null)}>
        <ModalDialog sx={{ maxWidth: 440, width: '100%', maxHeight: '95vh', overflowY: 'auto' }}>
          {detailsEvent &&
            (() => {
              const ev = detailsEvent;
              // Member linkage lives on parent_type/parent_id (member_id is a
              // legacy column). Only resolve a member when the parent is one.
              const linkedMemberId =
                ev.parent_type === 'member' ? ev.parent_id : ev.member_id || null;
              const assignedMember = linkedMemberId
                ? (members || []).find(
                    (m) => m.id === linkedMemberId || m.id === parseInt(linkedMemberId, 10)
                  )
                : null;
              const memberName = assignedMember
                ? assignedMember.alias || assignedMember.name || assignedMember.first_name
                : null;
              const typeLabel = EVENT_TYPE_LABELS[ev.type] || ev.type || 'Event';
              const isVirtual = !!ev.is_virtual;
              return (
                <>
                  <Box sx={{ display: 'flex', gap: 2, alignItems: 'flex-start', mb: 2 }}>
                    <Avatar
                      size="lg"
                      sx={{
                        '--Avatar-size': '56px',
                        bgcolor: getEmojiColor(ev.emoji || '📅', isDark),
                        fontSize: '1.75rem',
                        flexShrink: 0,
                      }}
                    >
                      {ev.emoji || '📅'}
                    </Avatar>
                    <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                      <Typography level="title-lg" noWrap>
                        {ev.title || '(untitled)'}
                      </Typography>
                      <Chip variant="soft" size="sm" sx={{ mt: 0.5 }}>
                        {typeLabel}
                      </Chip>
                    </Box>
                  </Box>
                  <Divider />
                  <DialogContent>
                    <Stack spacing={1.5} sx={{ mt: 1 }}>
                      <EventDetailRow
                        label="When"
                        value={formatEventDateRange(ev.date, ev.end_date)}
                      />
                      <EventDetailRow
                        label="Repeats"
                        value={describeRecurrence(ev.recurrence, ev.recurrence_end_date)}
                      />
                      <EventDetailRow
                        label="Reminder"
                        value={
                          ev.remind_days === undefined || ev.remind_days === null
                            ? null
                            : describeReminder(ev.remind_days)
                        }
                      />
                      <EventDetailRow label="Assigned to" value={memberName} />
                      <EventDetailRow label="Notes" value={ev.description} />
                      {isVirtual && (
                        <Typography level="body-xs" textColor="neutral.500" sx={{ mt: 0.5 }}>
                          This is a projection from your recurring costs / energy contracts — edit
                          it at the source.
                        </Typography>
                      )}
                    </Stack>
                  </DialogContent>
                  <DialogActions>
                    <Button variant="plain" color="neutral" onClick={() => setDetailsEvent(null)}>
                      Close
                    </Button>
                    {!isVirtual && (
                      <>
                        <Button
                          color="danger"
                          variant="plain"
                          startDecorator={<Delete />}
                          onClick={handleDeleteFromDetails}
                        >
                          Delete
                        </Button>
                        <Button
                          variant="solid"
                          startDecorator={<Edit />}
                          onClick={openEditFromDetails}
                        >
                          Edit
                        </Button>
                      </>
                    )}
                  </DialogActions>
                </>
              );
            })()}
        </ModalDialog>
      </Modal>

      <Modal open={open} onClose={() => setOpen(false)}>
        <ModalDialog sx={{ maxWidth: 500, width: '100%', maxHeight: '95vh', overflowY: 'auto' }}>
          <Box sx={{ display: 'flex', gap: 2, mb: 2, alignItems: 'flex-start' }}>
            <Box sx={{ position: 'relative' }}>
              <Avatar
                size="lg"
                role="button"
                tabIndex={0}
                sx={{
                  '--Avatar-size': '64px',
                  bgcolor: getEmojiColor(selectedEmoji, isDark),
                  fontSize: '2rem',
                  cursor: 'pointer',
                }}
                onClick={() => setEmojiPickerOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setEmojiPickerOpen(true);
                  }
                }}
              >
                {selectedEmoji}
              </Avatar>
              <IconButton
                size="sm"
                variant="solid"
                color="primary"
                aria-label="Change emoji"
                sx={{
                  position: 'absolute',
                  bottom: -4,
                  right: -4,
                  borderRadius: '50%',
                  border: '2px solid',
                  borderColor: 'background.surface',
                }}
                onClick={() => setEmojiPickerOpen(true)}
              >
                <Edit sx={{ fontSize: '0.8rem' }} />
              </IconButton>
            </Box>
            <Box sx={{ flexGrow: 1, pt: 0.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography level="title-lg">
                  {editingEvent?.id ? 'Edit Event' : 'New Event'}
                </Typography>
                {editingEvent?.id && (
                  <IconButton
                    size="sm"
                    variant="plain"
                    color="danger"
                    aria-label="Delete event"
                    onClick={handleDelete}
                  >
                    <Delete />
                  </IconButton>
                )}
              </Box>
              <Typography level="body-sm" color="neutral">
                Manage this calendar entry.
              </Typography>
            </Box>
          </Box>
          <Divider />
          <DialogContent sx={{ overflowX: 'hidden' }}>
            <form onSubmit={handleFormSubmit}>
              <Stack spacing={2} sx={{ mt: 1 }}>
                <FormControl required>
                  <FormLabel>Event Title</FormLabel>
                  <Input name="title" defaultValue={editingEvent?.title || ''} autoFocus />
                </FormControl>

                <Grid container spacing={2}>
                  <Grid xs={6}>
                    <FormControl required>
                      <FormLabel>Start Date</FormLabel>
                      <Input name="date" type="date" defaultValue={editingEvent?.date || ''} />
                    </FormControl>
                  </Grid>
                  <Grid xs={6}>
                    <FormControl>
                      <FormLabel>End Date</FormLabel>
                      <Input
                        name="end_date"
                        type="date"
                        defaultValue={editingEvent?.end_date || ''}
                      />
                    </FormControl>
                  </Grid>
                </Grid>
                <Grid container spacing={2}>
                  <Grid xs={6}>
                    <FormControl>
                      <FormLabel>Type</FormLabel>
                      <Select name="type" defaultValue={editingEvent?.type || 'event'}>
                        {EVENT_TYPES.map((t) => (
                          <Option key={t.value} value={t.value}>
                            {t.label}
                          </Option>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid xs={6}>
                    <FormControl>
                      <FormLabel>Recurrence</FormLabel>
                      <Select
                        name="recurrence"
                        value={recurrence}
                        onChange={(e, v) => setRecurrence(v)}
                      >
                        {RECURRENCE_OPTIONS.map((o) => (
                          <Option key={o.value} value={o.value}>
                            {o.label}
                          </Option>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                  {recurrence !== 'none' && (
                    <Grid xs={12}>
                      <FormControl>
                        <FormLabel>Repeat Until (Optional)</FormLabel>
                        <Input
                          name="recurrence_end_date"
                          type="date"
                          defaultValue={editingEvent?.recurrence_end_date || ''}
                        />
                        <Typography level="body-xs" mt={0.5}>
                          Leave blank to repeat forever
                        </Typography>
                      </FormControl>
                    </Grid>
                  )}
                </Grid>
                <FormControl>
                  <FormLabel>Reminder</FormLabel>
                  <Select name="remind_days" defaultValue={editingEvent?.remind_days ?? 0}>
                    <Option value={0}>Day of event</Option>
                    <Option value={1}>1 day before</Option>
                    <Option value={3}>3 days before</Option>
                    <Option value={7}>1 week before</Option>
                    <Option value={14}>2 weeks before</Option>
                  </Select>
                  <Typography level="body-xs" mt={0.5}>
                    Get a notification ahead of this event so you can prepare.
                  </Typography>
                </FormControl>
                <FormControl>
                  <FormLabel>Notes / Description</FormLabel>
                  <Textarea
                    name="description"
                    defaultValue={editingEvent?.description || ''}
                    minRows={3}
                  />
                </FormControl>
                <DialogActions sx={{ pt: 2 }}>
                  <Button variant="plain" color="neutral" onClick={() => setOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="solid">
                    Save
                  </Button>
                </DialogActions>
              </Stack>
            </form>
          </DialogContent>
        </ModalDialog>
      </Modal>

      <EmojiPicker
        open={emojiPickerOpen}
        onClose={() => setEmojiPickerOpen(false)}
        onEmojiSelect={(emoji) => {
          setSelectedEmoji(emoji);
          setEmojiPickerOpen(false);
        }}
        title="Select Event Emoji"
      />
    </Box>
  );
}
