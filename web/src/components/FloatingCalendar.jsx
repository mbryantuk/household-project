import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Box, Sheet, Typography, IconButton, Divider } from '@mui/joy';
import {
  Close,
  DragIndicator,
  ChevronLeft,
  ChevronRight,
  OpenInNew,
  Circle,
} from '@mui/icons-material';

export default function FloatingCalendar({
  dates = [],
  onClose,
  isPopout = false,
  isDocked = false,
  onPopout,
}) {
  const [pos, setPos] = useState({ x: 100, y: 100 });
  const [isDragging, setIsDragging] = useState(false);
  const [rel, setRel] = useState({ x: 0, y: 0 });
  const [isFocused, setIsFocused] = useState(true);
  const containerRef = useRef(null);

  const onMouseDown = (e) => {
    if (isPopout || isDocked) return;
    if (e.button !== 0) return;
    setIsDragging(true);
    const rect = containerRef.current.getBoundingClientRect();
    setRel({ x: e.pageX - rect.left, y: e.pageY - rect.top });
    e.stopPropagation();
  };

  useEffect(() => {
    if (isPopout || isDocked) return;
    const onMouseMove = (e) => {
      if (isDragging) setPos({ x: e.pageX - rel.x, y: e.pageY - rel.y });
    };
    const onMouseUp = () => setIsDragging(false);
    if (isDragging) {
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isDragging, rel, isPopout, isDocked]);

  const [currentDate, setCurrentDate] = useState(new Date());
  const [selectedDate, setSelectedDate] = useState(new Date());

  const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
  const firstDayOfMonth = (y, m) => new Date(y, m, 1).getDay();

  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const numDays = daysInMonth(year, month);
  const firstDay = (firstDayOfMonth(year, month) + 6) % 7;

  const days = [];
  const prevMonthDate = new Date(year, month - 1);
  const prevMonthDays = daysInMonth(prevMonthDate.getFullYear(), prevMonthDate.getMonth());
  for (let i = firstDay - 1; i >= 0; i--)
    days.push({ date: new Date(year, month - 1, prevMonthDays - i), isCurrentMonth: false });
  for (let i = 1; i <= numDays; i++)
    days.push({ date: new Date(year, month, i), isCurrentMonth: true });
  while (days.length < 42)
    days.push({
      date: new Date(year, month + 1, days.length - numDays - firstDay + 1),
      isCurrentMonth: false,
    });

  // Helper to normalize dates to YYYY-MM-DD for comparison
  const normalizeDate = (d) => {
    if (!d) return '';
    const dateObj = new Date(d);
    // If it's a string, we assume it might be YYYY-MM-DD which parses to UTC midnight
    // But we want to match it against local dates.
    // Easiest way: if input string is YYYY-MM-DD, just use that.
    if (typeof d === 'string' && d.match(/^\d{4}-\d{2}-\d{2}$/)) return d;

    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const day = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const selectedDateStr = normalizeDate(selectedDate);

  const eventsOnSelectedDate = useMemo(
    () =>
      (dates || []).filter((d) => {
        return normalizeDate(d.date) === selectedDateStr;
      }),
    [dates, selectedDateStr]
  );

  // Map of YYYY-MM-DD -> boolean
  const eventMap = useMemo(() => {
    const map = {};
    (dates || []).forEach((d) => {
      const key = normalizeDate(d.date);
      if (key) map[key] = true;
    });
    return map;
  }, [dates]);

  return (
    <Sheet
      ref={containerRef}
      variant="outlined"
      tabIndex={0}
      onFocus={() => setIsFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setIsFocused(false);
      }}
      sx={{
        position: isPopout || isDocked ? 'relative' : 'fixed',
        left: isPopout || isDocked ? 0 : pos.x,
        top: isPopout || isDocked ? 0 : pos.y,
        width: isPopout || isDocked ? '100%' : 350,
        height: isPopout || isDocked ? '100%' : 500,
        zIndex: 1300,
        display: 'flex',
        flexDirection: 'column',
        borderRadius: isPopout || isDocked ? 0 : 'md',
        boxShadow: 'lg',
        opacity: isPopout || isDocked ? 1 : isFocused ? 1 : 0.6,
        transition: 'opacity 0.2s',
      }}
    >
      <Box
        onMouseDown={onMouseDown}
        sx={{
          p: 1,
          bgcolor: 'background.level2',
          color: 'text.primary',
          display: 'flex',
          alignItems: 'center',
          cursor: isDocked ? 'default' : 'move',
        }}
      >
        {!isDocked && !isPopout && <DragIndicator fontSize="small" sx={{ mr: 1, opacity: 0.7 }} />}
        <Typography level="title-sm" sx={{ flexGrow: 1, color: 'inherit' }}>
          Calendar
        </Typography>
        {!isPopout && (
          <IconButton
            size="sm"
            variant="plain"
            color="inherit"
            onClick={onPopout}
            aria-label="Pop out"
          >
            <OpenInNew fontSize="inherit" />
          </IconButton>
        )}
        <IconButton
          size="sm"
          variant="plain"
          color="inherit"
          onClick={onClose}
          aria-label="Close"
          sx={{ ml: 1 }}
        >
          <Close fontSize="small" />
        </IconButton>
      </Box>

      <Box
        sx={{ p: 1.5, flexGrow: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
          <Typography level="title-sm" fontWeight="bold">
            {currentDate.toLocaleString('default', { month: 'long', year: 'numeric' })}
          </Typography>
          <Box>
            <IconButton
              size="sm"
              onClick={() => setCurrentDate(new Date(year, month - 1, 1))}
              aria-label="Previous month"
            >
              <ChevronLeft fontSize="small" />
            </IconButton>
            <IconButton
              size="sm"
              onClick={() => setCurrentDate(new Date(year, month + 1, 1))}
              aria-label="Next month"
            >
              <ChevronRight fontSize="small" />
            </IconButton>
          </Box>
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px', mb: 0.5 }}>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
            <Typography
              key={i}
              level="body-xs"
              fontWeight="bold"
              textColor="neutral.500"
              textAlign="center"
            >
              {d}
            </Typography>
          ))}
        </Box>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '2px', mb: 1 }}>
          {days.map((d, i) => {
            const dateStr = normalizeDate(d.date);
            const isSelected = dateStr === selectedDateStr;
            const hasEvent = eventMap[dateStr];

            return (
              <Box key={i} sx={{ position: 'relative' }}>
                <IconButton
                  size="sm"
                  variant={isSelected ? 'solid' : 'plain'}
                  color={isSelected ? 'primary' : 'neutral'}
                  onClick={() => setSelectedDate(d.date)}
                  aria-label={`Select ${d.date.toLocaleDateString('en-GB', {
                    weekday: 'long',
                    day: 'numeric',
                    month: 'long',
                  })}`}
                  sx={{
                    opacity: d.isCurrentMonth ? 1 : 0.3,
                    minHeight: 28,
                    minWidth: 28,
                    fontSize: 'xs',
                    width: '100%',
                  }}
                >
                  {d.date.getDate()}
                </IconButton>
                {hasEvent && (
                  <Box
                    sx={{
                      position: 'absolute',
                      bottom: 2,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      width: 4,
                      height: 4,
                      borderRadius: '50%',
                      bgcolor: isSelected ? 'common.white' : 'danger.500',
                    }}
                  />
                )}
              </Box>
            );
          })}
        </Box>
        <Divider sx={{ mb: 1 }} />
        <Box sx={{ flexGrow: 1, overflowY: 'auto', minHeight: 0 }}>
          {eventsOnSelectedDate.length > 0 ? (
            eventsOnSelectedDate.map((e) => (
              <Sheet
                key={e.id}
                variant="soft"
                sx={{
                  p: 0.75,
                  mb: 0.5,
                  borderRadius: 'sm',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 1,
                }}
              >
                <Typography fontSize="sm">{e.emoji || '📅'}</Typography>
                <Typography level="body-xs" fontWeight="bold">
                  {e.title}
                </Typography>
              </Sheet>
            ))
          ) : (
            <Typography level="body-xs" textAlign="center" sx={{ opacity: 0.5, mt: 2 }}>
              No events
            </Typography>
          )}
        </Box>
      </Box>
    </Sheet>
  );
}
