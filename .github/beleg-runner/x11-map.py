"""Observe the GUI only: align the Android screenshot to visible pixels in Xvfb."""
import json
import sys
import cv2 as cv
import numpy as np

source, target = [cv.imread(f, cv.IMREAD_GRAYSCALE) for f in sys.argv[1:]]
assert source is not None and target is not None, "no calibration frame"
sift = cv.SIFT_create(nfeatures=3200)
p, d = sift.detectAndCompute(source, None)
q, e = sift.detectAndCompute(target, None)
pairs = cv.BFMatcher().knnMatch(d, e, k=2)
good = [m for m, n in pairs if m.distance < 0.72*n.distance]
assert len(good) >= 16, "visible emulator GPS: not enough reliable pixel matches"
a = np.float32([p[m.queryIdx].pt for m in good])
b = np.float32([q[m.trainIdx].pt for m in good])
matrix, ground = cv.estimateAffinePartial2D(a, b, method=cv.RANSAC, ransacReprojThreshold=3)
assert matrix is not None and ground.sum() >= 16, "could not locate the emulator display in Xvfb"
good_source = a[ground.ravel() > 0]
assert np.ptp(good_source[:,0]) > source.shape[1]*.32 and np.ptp(good_source[:,1]) > source.shape[0]*.32, "matches must span the display"
h,w = source.shape
H,W = target.shape
assert .27 < matrix[0,0] < 1.8 and abs(matrix[0,1]) < .02, "bad simulator scale"
corners = np.array([[0,0,1],[w,h,1]]) @ matrix.T
assert np.min(corners) >= -5 and corners[1,0] <= W+5 and corners[1,1] <= H+5, "guest display must fit in the Xvfb image"
print(json.dumps(matrix.tolist()))

