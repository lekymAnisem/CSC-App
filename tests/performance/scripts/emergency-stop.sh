#!/bin/bash
# Emergency stop procedure for running load tests
# Usage: ./scripts/emergency-stop.sh

echo "=== EMERGENCY STOP PROCEDURE ==="
echo ""

echo "Step 1: Terminating all k6 processes..."
pkill -f 'k6 run' || true

echo "Step 2: Terminating any k6 operator pods..."
kubectl delete pods -l app.kubernetes.io/instance=k6 --ignore-not-found=true

echo "Step 3: Cancelling running TestRun jobs..."
kubectl delete testruns --all -n csc-app --ignore-not-found=true

echo "Step 4: Draining test nodes (if dedicated)..."
# Only run this if using dedicated test nodes
# kubectl cordon -l node-role=test=true --ignore-not-found=true

echo ""
echo "=== EMERGENCY STOP COMPLETE ==="
echo ""
echo "Next steps:"
echo "1. Check pod status: kubectl get pods -n csc-app"
echo "2. Verify queue processing: kubectl logs -n csc-app deployment/worker"
echo "3. ReviewPrometheus metrics: Look for error rate spikes"
echo "4. Check for stuck connections: kubectl exec -it <pod> -- netstat -an | grep :3000"