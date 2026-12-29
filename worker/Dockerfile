FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates curl python3 python3-venv libpython3.12 util-linux iverilog verilator yosys \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir cocotb==2.0.1
COPY scripts/setup_sv2v.sh /opt/setup_sv2v.sh
RUN bash /opt/setup_sv2v.sh /usr/local/bin
ENV PATH="/opt/venv/bin:$PATH" HOME=/tmp TMPDIR=/tmp PYTHONDONTWRITEBYTECODE=1 LANG=C.UTF-8
WORKDIR /opt/worker
COPY rtlgym/ rtlgym/
COPY tasks/ tasks/
COPY bridge.py benches.py LICENSE ./
USER 65534:65534
RUN python3 -B -c "import bridge, benches; assert all(bridge.handle({'op':'probe','task':t})['ready'] for t in ('led_blinker','popcount16','custom'))"
ENTRYPOINT ["/usr/bin/timeout","-k","5","300","/opt/venv/bin/python3","-B","/opt/worker/bridge.py"]
