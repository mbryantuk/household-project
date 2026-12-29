import { Typography } from '@mui/joy';

/**
 * Shared error state for dashboard widgets.
 *
 * Widgets that fetch their own data previously only handled the loading and
 * "no data" cases, so a failed query rendered a misleading empty state (or a
 * £0 / 0% figure) as if the household simply had no data. This surfaces the
 * failure distinctly, matching the error pattern used across the feature views.
 */
export default function WidgetErrorState({ error, label = 'data' }) {
  return (
    <Typography
      level="body-sm"
      color="danger"
      sx={{ textAlign: 'center', mt: 4, px: 2, overflowWrap: 'anywhere' }}
    >
      Could not load {label}: {error?.message || 'unknown error'}
    </Typography>
  );
}
