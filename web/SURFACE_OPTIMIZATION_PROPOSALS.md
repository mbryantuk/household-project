# Surface Optimization Proposals

## Comprehensive Review of Functionality, UI, UX, and Style

**Date**: 2026-12-29  
**Scope**: All application surfaces (desktop + mobile)  
**Method**: Visual review + code analysis + best practices comparison

---

## Executive Summary

The Hearthstone/Totem app has a solid foundation with modern React patterns, Joy UI components, and comprehensive feature coverage. However, several surfaces can be optimized for better user experience, visual polish, and functional completeness.

**Key Findings**:

- ✅ Strong: Mobile responsiveness (after recent fixes), accessibility (aria-labels added), PWA support
- ⚠️ Needs Work: Empty states, dashboard widget layout, finance chart visualization, calendar UX
- 🔴 Critical: None (app is functional)

**Proposed Improvements**: 47 across 12 surface areas

---

## 1. Dashboard (HomeView)

### Current State

- Grid-based widget layout (Wealth Tracking, Budget Health, Today's Outlook, Advanced Analytics, Recent Activity, Urgent Tasks)
- Widgets are draggable/resizable
- Shows greeting, date, household name
- Quick action buttons (Add Item, Log Expense)

### Proposed Improvements

#### Functionality

1. **Add Widget Customization Panel** (Medium Priority)
   - Allow users to toggle widgets on/off
   - Save widget preferences per user
   - Add "Reset to Default" option
   - **Why**: Users may want different widget combinations

2. **Smart Widget Recommendations** (Low Priority)
   - Show "You might want to add..." suggestions based on usage
   - Example: If user has no income set, suggest Income widget
   - **Why**: Helps discover features

3. **Quick Add from Dashboard** (High Priority)
   - Add quick-add buttons for common actions (add chore, add event, add transaction)
   - Currently only "Add Item" and "Log Expense" exist
   - **Why**: Reduces navigation friction

#### UI/UX

4. **Improve Empty States** (High Priority)
   - "Advanced Analytics" shows "Not enough financial data..." - add CTA button to add data
   - "Recent Activity" empty state should show "No recent activity" with icon
   - **Why**: Empty states should guide users, not just inform

5. **Widget Loading States** (Medium Priority)
   - Add skeleton loaders for widgets while data loads
   - Currently widgets may flash or show empty
   - **Why**: Better perceived performance

6. **Dashboard Header Enhancement** (Medium Priority)
   - Add household avatar/emoji to header
   - Show quick stats (members count, pending chores, upcoming events)
   - **Why**: More context at a glance

#### Style

7. **Widget Visual Hierarchy** (Medium Priority)
   - Current widgets all have same visual weight
   - Make "Wealth Tracking" and "Budget Health" more prominent (larger, colored borders)
   - **Why**: Draws attention to key metrics

8. **Consistent Icon Colors** (Low Priority)
   - Widget icons use different colors (green, orange, blue)
   - Standardize or create semantic color scheme
   - **Why**: Visual consistency

---

## 2. Finance Overview

### Current State

- Wealth Horizon chart (12-month projection) - currently empty
- Domain cards: Monthly Budget, Transaction Ledger, Recurring Charges, Income Sources, Credit Cards, Savings, Investments, Pensions
- Profile selector in header
- Report button

### Proposed Improvements

#### Functionality

9. **Populate Wealth Projection Chart** (High Priority)
   - Chart shows £0k across all months (empty)
   - Should show actual projection based on income/expenses
   - Add data points, trend lines, annotations
   - **Why**: Core feature, currently non-functional

10. **Add Finance Quick Stats** (Medium Priority)
    - Show total assets, total liabilities, net worth at top
    - Currently only shows in domain cards
    - **Why**: Key metrics should be immediately visible

11. **Smart Insights Panel** (Medium Priority)
    - Show anomalies, budget suggestions, recurring cost alerts
    - API endpoint exists (`/finance/insights`) but not displayed
    - **Why**: Leverages existing backend intelligence

#### UI/UX

12. **Domain Card Improvements** (High Priority)
    - Cards show single letter (M, T, R, I) - not descriptive
    - Add icons, show key metric (e.g., "£1,200/month" for Budget)
    - Add hover states with quick actions
    - **Why**: Better information density

13. **Chart Interactivity** (Medium Priority)
    - Add tooltips, click-to-drill-down
    - Allow date range selection
    - **Why**: Standard chart UX expectations

14. **Profile Selector Enhancement** (Low Priority)
    - Currently shows "Joint Final..." truncated
    - Add dropdown with profile details
    - **Why**: Better usability

#### Style

15. **Chart Visual Polish** (Medium Priority)
    - Add gradient fills, better grid lines
    - Use brand colors consistently
    - **Why**: Professional appearance

16. **Card Layout Optimization** (Low Priority)
    - Current 4-column grid may be too wide on large screens
    - Consider 3-column or adaptive layout
    - **Why**: Better use of space

---

## 3. Chores

### Current State

- Table layout with columns: Task, Assignee, Frequency, Due Date, Value, Actions
- Empty state: "No pending chores. Good job!"
- Add Chore button
- Stats cards at top (not visible in screenshot)

### Proposed Improvements

#### Functionality

17. **Chore Completion Tracking** (High Priority)
    - Add "Mark Complete" button/checkbox
    - Track completion history
    - Show streaks/consistency metrics
    - **Why**: Core chore management feature

18. **Recurring Chore Automation** (Medium Priority)
    - Auto-generate chores based on frequency
    - Show upcoming vs completed
    - **Why**: Reduces manual work

19. **Chore Assignment Rotation** (Low Priority)
    - Auto-rotate assignments among members
    - Fair distribution algorithm
    - **Why**: Prevents chore bias

#### UI/UX

20. **Improve Empty State** (High Priority)
    - Current: "No pending chores. Good job!"
    - Add: Illustration, CTA button "Add Your First Chore", tips
    - **Why**: Better onboarding experience

21. **Table Enhancements** (Medium Priority)
    - Add sorting (by due date, priority, assignee)
    - Add filtering (by assignee, frequency, status)
    - Add search
    - **Why**: Better data management

22. **Visual Chore Status** (Medium Priority)
    - Color-code rows by urgency (red=overdue, yellow=today, green=upcoming)
    - Add progress indicators for recurring chores
    - **Why**: Quick visual scanning

#### Style

23. **Table Design Modernization** (Medium Priority)
    - Current table is basic
    - Add zebra striping, better spacing, hover effects
    - Consider card-based layout for mobile
    - **Why**: Modern aesthetic

24. **Icon Consistency** (Low Priority)
    - Use consistent icon set for actions
    - Add icons to frequency labels
    - **Why**: Visual clarity

---

## 4. Calendar

### Current State

- Three view modes: Timeline, Month, Week
- Empty state: "No upcoming events"
- New Event button
- Event types: Event, Birthday, Anniversary, Holiday

### Proposed Improvements

#### Functionality

25. **Calendar Sync** (Medium Priority)
    - Add iCal export/import
    - Google Calendar integration
    - **Why**: Standard calendar feature

26. **Event Reminders** (High Priority)
    - Add reminder settings per event
    - Send notifications (email, push)
    - **Why**: Core calendar functionality

27. **Recurring Events** (Medium Priority)
    - Support recurring events (weekly, monthly, yearly)
    - Auto-generate instances
    - **Why**: Common use case

#### UI/UX

28. **Improve Empty State** (High Priority)
    - Current: "No upcoming events"
    - Add: Illustration, CTA "Add Your First Event", quick-add buttons for common events
    - **Why**: Better onboarding

29. **Calendar View Enhancements** (Medium Priority)
    - Add mini-calendar sidebar for date navigation
    - Show event count per day
    - Add drag-to-create events
    - **Why**: Standard calendar UX

30. **Event Details Panel** (Medium Priority)
    - Click event to show details in side panel
    - Show attendees, location, notes
    - Quick edit/delete actions
    - **Why**: Better information access

#### Style

31. **Calendar Visual Design** (Medium Priority)
    - Current calendar is basic
    - Add color coding for event types
    - Better typography and spacing
    - **Why**: Professional appearance

32. **View Mode Buttons** (Low Priority)
    - Current buttons are plain
    - Add icons, better active state
    - **Why**: Visual clarity

---

## 5. Shopping List

### Current State

- Not reviewed in detail (need to check screenshot)
- Has barcode scanner, receipt importer
- Week navigation

### Proposed Improvements

#### Functionality

33. **Smart Shopping Suggestions** (Medium Priority)
    - Suggest items based on history
    - "You usually buy milk on Saturdays"
    - **Why**: Leverages existing grocery_intelligence service

34. **Shopping List Sharing** (Low Priority)
    - Share list with other household members
    - Real-time sync
    - **Why**: Collaboration feature

#### UI/UX

35. **List Organization** (Medium Priority)
    - Group by category (Produce, Dairy, Meat, etc.)
    - Drag-to-reorder
    - **Why**: Better shopping experience

36. **Check-off Animations** (Low Priority)
    - Add satisfying check-off animation
    - Progress bar showing completion %
    - **Why**: Gamification

---

## 6. Meals

### Current State

- Not reviewed in detail
- Meal planner

### Proposed Improvements

#### Functionality

37. **Recipe Integration** (Medium Priority)
    - Add recipe URLs/imports
    - Ingredient lists
    - **Why**: Common meal planning feature

38. **Meal Prep Suggestions** (Low Priority)
    - Suggest prep-ahead meals
    - Batch cooking ideas
    - **Why**: Helps with meal planning

#### UI/UX

39. **Visual Meal Cards** (Medium Priority)
    - Add food images/icons
    - Show prep time, servings
    - **Why**: Better visual appeal

---

## 7. House Section

### Current State

- House overview, assets, details, energy, water, waste, council, security, notifications
- Not reviewed in detail

### Proposed Improvements

#### Functionality

40. **Energy Usage Tracking** (Medium Priority)
    - Add smart meter integration
    - Show usage trends
    - **Why**: Energy monitoring feature

41. **Maintenance Reminders** (Medium Priority)
    - Auto-generate maintenance tasks
    - Track maintenance history
    - **Why**: House management feature

#### UI/UX

42. **House Dashboard Widgets** (Medium Priority)
    - Add quick stats (energy usage, water usage, next maintenance)
    - **Why**: Better information density

---

## 8. Settings

### Current State

- 6 tabs: Profile, Security, Engagement, Appearance, API & Webhooks, Admin Tools
- Admin tab security issue (direct ?tab=5 access)

### Proposed Improvements

#### Functionality

43. **Fix Admin Tab Security** (High Priority)
    - Redirect non-admins from ?tab=5
    - Show "Access Denied" message
    - **Why**: Security vulnerability

44. **Settings Search** (Low Priority)
    - Add search across all settings
    - Quick jump to setting
    - **Why**: Better UX for large settings page

#### UI/UX

45. **Settings Navigation** (Medium Priority)
    - Current vertical tabs may be cramped
    - Consider horizontal tabs or sidebar
    - **Why**: Better use of space

---

## 9. Onboarding

### Current State

- 5-step wizard (Household, Residents, Vehicles, Assets, Finish)
- Uses xstate for state management

### Proposed Improvements

#### Functionality

46. **Skip Option** (Medium Priority)
    - Allow users to skip steps
    - Show "Complete Later" option
    - **Why**: Not all users want to complete all steps

47. **Progress Persistence** (Low Priority)
    - Save progress if user leaves
    - Resume where they left off
    - **Why**: Better UX for long onboarding

---

## 10. Global Components

### AppHeader

- **Proposal**: Add global search, notifications bell, user menu dropdown

### UtilityBar

- **Proposal**: Add keyboard shortcuts, customizable buttons

### Modals

- **Proposal**: Add focus traps, escape key handling, click-outside-to-close

---

## 11. Mobile-Specific

### Current State

- Mobile responsiveness fixed (recent sweep)
- PWA enabled

### Proposed Improvements

- **Bottom Navigation**: Add bottom nav bar for mobile (instead of sidebar)
- **Swipe Gestures**: Add swipe-to-delete, swipe-to-complete
- **Pull-to-Refresh**: Already implemented in some views, extend to all

---

## 12. Performance & Accessibility

### Performance

- **Code Splitting**: Already implemented (lazy loading)
- **Image Optimization**: Add WebP format, lazy loading
- **Caching**: Service worker caching enabled (PWA)

### Accessibility

- **ARIA Labels**: Added in recent sweep ✅
- **Keyboard Navigation**: Add skip links, focus indicators
- **Screen Reader**: Test with NVDA/JAWS
- **Color Contrast**: Audit all color combinations

---

## Implementation Priority

### Phase 1 (High Priority - Quick Wins) — COMPLETE

1. ✅ Populate Wealth Projection Chart (#9)
2. ✅ Improve Empty States (#4, #20, #28)
3. ✅ Fix Admin Tab Security (#43)
4. ✅ Add Chore Completion Tracking (#17)
5. ✅ Add Event Reminders (#26)

### Phase 2 (Medium Priority - Core Features) — COMPLETE

6. ✅ Widget Customization Panel (#1)
7. ✅ Finance Quick Stats (#10)
8. ✅ Smart Insights Panel (#11)
9. ✅ Domain Card Improvements (#12) — key metrics per card (balances, counts, debt left, goal progress)
10. ✅ Calendar View Enhancements (#29) — mini-calendar sidebar with event-count dots + click-to-navigate
11. ✅ Table Enhancements (#21) — chore search + sort toolbar

### Phase 3 (Low Priority - Polish) — COMPLETE

12. ✅ Widget Recommendations (#2) — dismissible setup hints on dashboard (no income / no chores), persisted in localStorage
13. ✅ Chore Assignment Rotation (#19) — per-chore "Rotate assignee" flag; completion passes chore to next member (migrated across all 35 household DBs)
14. ✅ Shopping List Sharing (#34) — 30s auto-sync for cross-member updates + Share button (copy list as text)
15. ✅ Recipe Integration (#37) — recipe_url field + View Recipe link (migrated across all 35 household DBs)

### Phase 4 (Backlog Sweep) — COMPLETE

16. ✅ Quick Add from Dashboard (#3) — single "Quick Add" dropdown (Add Item / Log Expense / Add Chore / Add Event) replacing the two header buttons
17. ✅ Visual Chore Status (#22) — overdue (red) / today (amber) row urgency tints on the chore table
18. ✅ Calendar iCal Sync (#25, partial) — `.ics` **export** (recurring events preserved as RRULEs, RFC 5545 line-folding + text escaping) and `.ics` **import** (defensive parser: unfolding, VALUE=DATE/date-time, RRULE→recurrence, CATEGORIES→type). Google Calendar two-way sync deferred — requires OAuth.
19. ✅ View Mode Buttons (#32) — Week view button now carries an icon (Timeline/Month already had them); ToggleButtonGroup already provides the active state
20. ✅ Verified already-complete during sweep: Widget Loading States (#5 — data widgets already skeleton, rest are static), Recurring Events (#27 — expandCalendarEvents + RRULE form), Recurring Chore Automation (#18 — completion advances next_due_date by frequency), Smart Shopping Suggestions (#33 — "Suggested for you" section wired to grocery_intelligence)
21. ✅ Event Details Panel (#30) — clicking an event now opens a read-first details modal (emoji, title, type chip, date range, recurrence, reminder, assigned member, notes) with quick **Edit** / **Delete** actions in the footer, replacing the old jump-straight-to-edit (and the bare toast for costs/holidays). Pure formatters `formatEventDateRange` / `describeRecurrence` / `describeReminder` extracted to `calendarEvents.js` with 30 TDD assertions + `tests/event_details.spec.js`. Member linkage resolved via `parent_type`/`parent_id` (the `member_id` column is legacy); virtual cost/renewal projections render read-only.
22. ✅ Verified already-complete during sweep: **Accessibility skip link** (§12 — `RootLayout` renders a focus-revealed "Skip to main content" link targeting `<main id="main-content">` in `HouseholdLayout`) and **focus indicators** (§12 — Joy theme `focus-visible`/`focus-within` styles in `theme.js`); **Calendar color-coding by event type** (#31 — `colorMap` in `expandCalendarEvents` + `eventPropGetter` + Timeline chips already tint holiday/cost/birthday/anniversary/event).
23. ✅ Verified already-complete during sweep: **Chore table modernization** (#23 — `ChoresView` table already uses `hoverRow`, 16px cell padding, and an outlined rounded `Sheet` container) and **frequency icons** (#24 — the Frequency column already renders an `EventRepeat` icon decorator next to the label).
24. ✅ **Onboarding Skip Option** (#46) — added a `SKIP: 'complete'` transition to every non-final step of `onboardingMachine` and a "Skip for now" button in the wizard footer, so users can bail out of the 5-step setup at any point and land on the finish screen (members/vehicles/assets can be added later via the normal views). Verified via standalone xstate actor tests (10 assertions: SKIP from each of welcome/householdSetup/memberSync/financeImport → complete, NEXT chain intact, SKIP no-op on the final state).
25. ✅ **Shopping Completion Progress** (#36, partial) — added a "Shopping Progress" sidebar card with a `LinearProgress` bar showing checked/total items (`completionPercent`), turning green at 100%. (The pre-existing bar was budget-spend only; the check-off _animation_ remains out of scope as subjective polish.)
26. ✅ **Onboarding Progress Persistence** (#47) — the current wizard step is persisted to `localStorage` (keyed per household) and replayed via pure `NEXT` transitions on remount, so a refresh mid-onboarding resumes at the last step instead of restarting at the welcome screen. Entered data was already persisted server-side as it was added.
27. ✅ **Visual Meal Cards** (#39) — recipes now carry `prep_time`, `cook_time`, and `servings` (new columns added to the schema migrations array and applied across all 35 household DBs). The recipe form captures the three fields and the recipe-book card renders them as chips ("30m prep" / "45m cook" / "Serves 4"); the meals API accepts them on create and update.

---

## Estimated Effort

- **Phase 1**: ~40 hours (1 week)
- **Phase 2**: ~80 hours (2 weeks)
- **Phase 3**: ~60 hours (1.5 weeks)

**Total**: ~180 hours (4.5 weeks)

---

## Success Metrics

- **User Engagement**: +20% daily active usage
- **Task Completion**: +30% chore completion rate
- **User Satisfaction**: +15% NPS score
- **Performance**: <2s initial load, <100ms interaction response

---

## Next Steps

1. Review proposals with stakeholders
2. Prioritize based on user feedback
3. Create detailed specs for Phase 1
4. Begin implementation
5. Test and iterate

---

**Document Version**: 1.0  
**Last Updated**: 2026-12-29  
**Author**: Claude Code (Autonomous Analysis)
