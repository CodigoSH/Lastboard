**Service widgets: point at a chart to read it**

### Added
- A **Service** widget that reads a self-hosted service through its own API and controls it from the board. The first two services:
  - **AdGuard Home**: queries, blocked share, response time, an activity chart, the most blocked domains and busiest clients, and the lists and rules in use. Pause protection for a while or until you turn it back on, and switch safe browsing, parental control and safe search.
  - **MySpeed**: the last test, a chart of the last 24 hours, 7 or 30 days, minimum, average and maximum, and the tests and failures of the period. Run a test now, and pause or resume the automatic tests.
- Point at a chart, or touch it, to read it: a mark follows the pointer and a box says when that bar or point is from and the value of each line, with its unit. New in this beta.
- Every block of the tile can be shown or hidden, and the tile adapts to its size: the first figures on a one-row tile, everything the service reads on a large one.
- A button that could change something you would not want changed by accident asks first, saying what will happen. While the service does it the tile says what is under way, and a notice confirms when it is done.
- A permission, **Control services from their widgets**, for the buttons that change something on the service. An account with the full Homelab set gets it when you update; any other keeps it off until you turn it on.
- An API widget made with the AdGuard Home preset offers to become the AdGuard Home widget, keeping its address, credential, place and size. Nothing is converted on its own.
- The demo has both widgets, with buttons that work for the visit.
- Documentation for the Service widget and its two services.
