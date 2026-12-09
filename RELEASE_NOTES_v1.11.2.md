**Network traffic in the Docker panel**

### Added

- The side panel of a running container now shows what it has received and sent over the network since it started, as one line in the summary. These are the totals Docker already keeps: nothing is stored, they start again from zero when the container restarts, and the line is left out for a stopped container or when the engine lists no network interface (a container on the host's own network, for instance).
